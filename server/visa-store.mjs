import { createHash, createHmac } from 'node:crypto';

// Keeps the encrypted copies made by lib/visa-cloud.mjs in Upstash Redis, through its REST API.
// It never sees the four words, the statuses or any case details. `who` is the browser's slow hash of an application,
// used only to keep one record per application.

const YEAR = 365 * 86400;
// Per visitor address. Four random words cannot be guessed at this rate; it also stops the store being filled.
const LIMITS = { read: [30, 600], write: [30, 600], delete: [10, 600], create: [5, 86400], replace: [3, 86400] };
const HEX = /^[0-9a-f]{64}$/;
const problem = status => Object.assign(Error('visa store'), { status });
const hash = value => createHash('sha256').update(value).digest('hex');

export function redisFrom(env, request = fetch) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return async commands => {
    const response = await request(`${url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(commands), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw problem(503);
    return (await response.json()).map(item => { if (item.error) throw problem(503); return item.result; });
  };
}

/** `secret` keys the application marker, so a copy of the database alone cannot be searched for an application. */
export function makeVisaStore(redis, secret) {
  // Takes the application for this record, unless a live record already has it.
  async function claim(owner, key) {
    const [free] = await redis([['SET', owner, key, 'EX', YEAR, 'NX']]);
    if (free) return;
    const [holder] = await redis([['GET', owner]]);
    const [live] = holder ? await redis([['GET', holder]]) : [null];
    if (live) throw problem(409);
    await redis([['SET', owner, key, 'EX', YEAR]]);
  }
  return async function visaStore({ op, id, data, who } = {}, address) {
    if (!Object.hasOwn(LIMITS, op) || typeof id !== 'string' || !HEX.test(id)) throw problem(400);
    const creates = op === 'create' || op === 'replace';
    if (creates && (typeof who !== 'string' || !HEX.test(who))) throw problem(400);
    const writes = op === 'write' || creates;
    if (writes && (typeof data !== 'string' || data.length > 80_000 || !/^[A-Za-z0-9+/=]{16}\.[A-Za-z0-9+/=]+$/.test(data))) throw problem(400);
    const [max, seconds] = LIMITS[op];
    const counter = `visa:limit:${op}:${hash(address)}`;
    const [count] = await redis([['INCR', counter], ['EXPIRE', counter, seconds, 'NX']]);
    if (count > max) throw problem(429);
    const key = `visa:record:${hash(id)}`;
    const link = `visa:owner-of:${hash(id)}`;
    if (op === 'read') {
      const [found] = await redis([['GET', key]]);
      if (!found) throw problem(404);
      return { data: found };
    }
    if (op === 'delete') {
      const [owner] = await redis([['GET', link]]);
      await redis([['DEL', key], ['DEL', link], ...(owner ? [['DEL', owner]] : [])]);
      return {};
    }
    if (op === 'write') {
      // Updating never brings back a deleted record.
      const [stored, owner] = await redis([['SET', key, data, 'EX', YEAR, 'XX'], ['GET', link]]);
      if (!stored) throw problem(404);
      if (owner) await redis([['EXPIRE', link, YEAR], ['EXPIRE', owner, YEAR]]);
      return {};
    }
    const owner = `visa:owner:${createHmac('sha256', secret).update(who).digest('hex')}`;
    if (op === 'replace') {
      const [old] = await redis([['GET', owner]]);
      if (old) await redis([['DEL', old], ['DEL', old.replace('visa:record:', 'visa:owner-of:')], ['DEL', owner]]);
    }
    await claim(owner, key);
    const [stored] = await redis([['SET', key, data, 'EX', YEAR, 'NX'], ['SET', link, owner, 'EX', YEAR]]);
    if (!stored) throw problem(409);
    return {};
  };
}

export async function handleVisa(req, res, redis = redisFrom(process.env), secret = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || 'local') {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'GET') return res.status(200).json({ enabled: !!redis });
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  if (!redis) return res.status(503).json({ error: 'Not configured' });
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return res.status(415).json({ error: 'JSON required' });
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'Forbidden' });
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { throw problem(400); } }
    // Vercel sets x-real-ip itself, so a visitor cannot choose it.
    return res.status(200).json(await makeVisaStore(redis, secret)(body ?? {}, String(req.headers['x-real-ip'] ?? 'local')));
  } catch (error) {
    return res.status(error.status ?? 503).json({ error: 'Request failed' });
  }
}
