import { createHash } from 'node:crypto';
import { parse } from 'node-html-parser';
import { ceacDate, cleanDetails } from '../lib/visa.mjs';
import { redisFrom } from './visa-store.mjs';

// Looks a case up on CEAC for the visitor who asks. The request steps follow https://github.com/Andision/CEACStatusBot.
// Case details are used for this one lookup. They are never stored or logged.

const ROOT = 'https://ceac.state.gov';
const PAGE = `${ROOT}/ceacstattracker/status.aspx`;
const CAPTCHA = 'c_status_ctl00_contentplaceholder1_defaultcaptcha';
const FORM = 'ctl00$ContentPlaceHolder1$';
const RESULT = '#ctl00_ContentPlaceHolder1_ucApplicationStatusView_';
const ATTEMPTS = 3;
const DEADLINE = 50_000;
const LIMIT = [6, 3600];
const BLOCK_PAUSE = 30 * 60_000;

const failure = (code, status = 502) => Object.assign(Error(code), { code, status });
const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Keeps CEAC's session cookies between the requests of one lookup. */
function browse(request, signal) {
  const cookies = new Map();
  return async (address, options = {}) => {
    const url = new URL(address, PAGE);
    if (url.origin !== ROOT) throw failure('changed');
    let response;
    try {
      response = await request(url, {
        ...options, signal, redirect: 'manual',
        headers: {
          'User-Agent': 'zbao-visa/1.0', 'Accept-Language': 'en',
          Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '), ...options.headers,
        },
      });
    } catch { throw failure('unavailable'); }
    // A block is CEAC's answer. Nothing here tries to get around it.
    if (response.status === 403 || response.status === 429) throw failure('blocked', 503);
    if (!response.ok) throw failure('unavailable');
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=;]+)=([^;]*)/.exec(cookie) ?? [];
      if (name) cookies.set(name, value);
    }
    return response;
  };
}

async function attempt(details, visit, readCaptcha) {
  const page = parse(await (await visit(`${PAGE}?App=NIV`)).text());
  const image = page.querySelector(`#${CAPTCHA}_CaptchaImage`)?.getAttribute('src');
  const posts = page.querySelectorAll('#Location_Dropdown option');
  if (!image || !posts.length) throw failure('changed');
  const post = posts.find(option => text(option).toUpperCase().includes(details.location));
  if (!post) throw failure('location', 400);
  const code = await readCaptcha(Buffer.from(await (await visit(image)).arrayBuffer()));
  if (!code) return null;

  const body = new URLSearchParams();
  for (const input of page.querySelectorAll('input[type="hidden"]'))
    if (input.getAttribute('name')) body.set(input.getAttribute('name'), input.getAttribute('value') ?? '');
  for (const [name, value] of Object.entries({
    ctl00$ToolkitScriptManager1: `${FORM}UpdatePanel1|${FORM}btnSubmit`,
    __EVENTTARGET: `${FORM}btnSubmit`, __EVENTARGUMENT: '', __LASTFOCUS: '', __ASYNCPOST: 'true',
    [`LBD_BackWorkaround_${CAPTCHA}`]: '1',
    [`${FORM}Visa_Application_Type`]: 'NIV',
    [`${FORM}Location_Dropdown`]: post.getAttribute('value') ?? '',
    [`${FORM}Visa_Case_Number`]: details.caseNumber,
    [`${FORM}Captcha`]: code,
    [`${FORM}Passport_Number`]: details.passport,
    [`${FORM}Surname`]: details.surname,
  })) body.set(name, value);
  const answer = parse(await (await visit(PAGE, { method: 'POST', body })).text());

  const read = name => text(answer.querySelector(`${RESULT}${name}`));
  const status = read('lblStatus');
  if (status) {
    if (read('lblCaseNo').toUpperCase() !== details.caseNumber) throw failure('details', 404);
    return {
      status, caseNumber: details.caseNumber, created: ceacDate(read('lblSubmitDate')),
      updated: ceacDate(read('lblStatusDate')), message: read('lblMessage').slice(0, 900),
    };
  }
  const problem = ['#ctl00_ContentPlaceHolder1_ValidationSummary1', '#ctl00_ContentPlaceHolder1_lblError']
    .map(selector => text(answer.querySelector(selector))).join(' ');
  // Only a misread CAPTCHA, or no explanation at all, is worth another try.
  if (/case|application|passport|surname/i.test(problem) && !/code entered|captcha/i.test(problem)) throw failure('details', 404);
  return null;
}

export async function checkCase(details, { request = fetch, readCaptcha, signal = AbortSignal.timeout(DEADLINE) }) {
  for (let tries = 0; tries < ATTEMPTS; tries++) {
    const result = await attempt(details, browse(request, signal), readCaptcha);
    if (result) return result;
  }
  throw failure('unread');
}

const recent = new Map();
async function allowed(address, redis) {
  const [max, seconds] = LIMIT;
  const key = `visa:limit:check:${createHash('sha256').update(address).digest('hex')}`;
  if (redis) {
    const [count] = await redis([['INCR', key], ['EXPIRE', key, seconds, 'NX']]);
    return count <= max;
  }
  // Without a database each running server keeps its own count.
  const now = Date.now();
  for (const [name, entry] of recent) if (entry.until < now) recent.delete(name);
  const entry = recent.get(key) ?? { count: 0, until: now + seconds * 1000 };
  recent.set(key, entry);
  return ++entry.count <= max;
}

let blockedUntil = 0;
export async function handleCheck(req, res, options = {}) {
  const { redis = redisFrom(process.env), check = checkCase } = options;
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method' }); }
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return res.status(415).json({ error: 'json' });
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'forbidden' });
  try {
    let body;
    try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { throw failure('details', 400); }
    const fields = ['location', 'caseNumber', 'passport', 'surname'];
    if (fields.some(name => typeof body?.[name] !== 'string' || body[name].length > 80)) throw failure('details', 400);
    const { details, errors } = cleanDetails(body);
    if (Object.keys(errors).length) throw failure('details', 400);
    if (Date.now() < blockedUntil) throw failure('blocked', 503);
    if (!await allowed(String(req.headers['x-real-ip'] ?? 'local'), redis)) throw failure('limit', 429);
    // Loaded only for a lookup, because the model takes a moment to start.
    const readCaptcha = async image => (await import('./captcha/read.mjs')).readCaptcha(image);
    return res.status(200).json(await check(details, { readCaptcha }));
  } catch (error) {
    if (error.code === 'blocked' && Date.now() >= blockedUntil) blockedUntil = Date.now() + BLOCK_PAUSE;
    if (!error.code || !error.status) console.error('visa check failed:', error.name);
    return res.status(error.status ?? 502).json({ error: error.status && error.code ? error.code : 'unavailable' });
  }
}
