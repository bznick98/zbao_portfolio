// Pure logic for the Visa page: reading a CEAC result, keeping the history and building the browser helpers.
// The manual lookup runs entirely in the visitor's browser. server/visa-check.mjs reuses the date and form checks.

export const CEAC_URL = 'https://ceac.state.gov/CEACStatTracker/Status.aspx?App=NIV';
export const RESULT_HASH = '#visa/result/';

const line = value => value.replace(/\s+/g, ' ').trim();

/** CEAC writes dates as 25-Nov-2026. Returns 2026-11-25, or '' when the text is not such a date. */
export function ceacDate(value) {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value ?? '');
  const month = match && 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(match[2].toLowerCase());
  if (!match || month % 3 !== 0) return '';
  return `${match[3]}-${String(month / 3 + 1).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

/** Reads the text of a CEAC result page. Returns null when the text holds no result. */
export function parseResult(text) {
  const match = /IMMIGRANT VISA APPLICATION\s+([A-Za-z][A-Za-z ()/-]{1,48}?)\s+Application ID(?: or Case Number)?\s*:\s*([A-Z0-9]+)([\s\S]*)/i.exec(String(text ?? '').replace(/\u00a0/g, ' '));
  if (!match) return null;
  const rest = match[3];
  const created = /Case Created\s*:\s*(\S+)/i.exec(rest);
  const updated = /Case Last Updated\s*:\s*(\S+)/i.exec(rest);
  const last = updated ?? created;
  const after = last ? rest.slice(last.index + last[0].length) : '';
  // The explanation is the paragraph after the dates. The lookup form follows it on the same page.
  const message = line(after.split(/\n\s*\n\s*(?=\S)|\bClose\b|Visa Application Type/i).find(part => part.trim()) ?? '');
  return {
    status: line(match[1]), caseNumber: match[2].toUpperCase(),
    created: ceacDate(created?.[1]), updated: ceacDate(updated?.[1]), message: message.slice(0, 900),
  };
}

/** @type {[RegExp, string, string][]} */
const MEANINGS = [
  [/^issued/i, 'good', '签证已签发，正在打印或寄送护照。'],
  [/^refused/i, 'wait', '目前不能签发。如果面签时收到 221(g) 通知，行政审查期间通常也显示 Refused，不一定是最终拒签，请以领事馆给你的通知为准。'],
  [/^administrative processing/i, 'wait', '正在行政审查，需要继续等待。'],
  [/^application received/i, 'wait', '申请已收到，等待面签或处理。'],
  [/^ready/i, 'wait', '案件已就绪，可以面签或等待领事馆处理。'],
  [/^(in transit|transfer in progress)/i, 'wait', '案件正在转往领事馆。'],
  [/^no status/i, 'wait', '还没有状态。刚提交 DS-160 时比较常见。'],
];
export function explain(status) {
  const found = MEANINGS.find(([pattern]) => pattern.test(status));
  return found ? { tone: found[1], text: found[2] } : { tone: 'wait', text: '请以 CEAC 页面上的英文说明为准。' };
}

export function localDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/**
 * History is newest first. Each entry is one state of the case, with the first and last time it was seen,
 * so checking every day extends the current entry and only a real change adds a row.
 */
export function addResult(history, result, now = new Date()) {
  const at = now.toISOString();
  const [latest, ...older] = history;
  if (latest && latest.status === result.status && latest.updated === result.updated)
    return [{ ...latest, ...result, lastSeen: at, checks: latest.checks + 1 }, ...older];
  return [{ ...result, firstSeen: at, lastSeen: at, checks: 1 }, ...history];
}

/** Normalises the form. Returns the fields that still need attention in `errors`. */
export function cleanDetails(input) {
  const details = {
    location: line(input.location ?? '').toUpperCase(),
    caseNumber: (input.caseNumber ?? '').replace(/\s/g, '').toUpperCase(),
    passport: (input.passport ?? '').replace(/\s/g, '').toUpperCase(),
    surname: line(input.surname ?? '').toUpperCase().slice(0, 5).trim(),
  };
  const errors = {};
  if (!details.location) errors.location = '请选择面签地点';
  if (!/^[A-Z0-9]{8,20}$/.test(details.caseNumber)) errors.caseNumber = '请填 DS-160 确认页上的编号，例如 AA00ABC123';
  if (!/^[A-Z0-9]{5,20}$/.test(details.passport)) errors.passport = '请填护照号，只含字母和数字';
  if (!/^[A-Z][A-Z '-]*$/.test(details.surname)) errors.surname = '请填护照上的拼音姓氏';
  return { details, errors };
}

export const mask = value => value.length <= 4 ? '••••' : `${value.slice(0, 2)}${'•'.repeat(value.length - 4)}${value.slice(-2)}`;

// Runs on ceac.state.gov when the visitor clicks the bookmark. It is turned into text, so it cannot use anything
// outside its own body. The visitor types the CAPTCHA and submits the form; the helper does neither.
function helper(details, home) {
  if (location.hostname !== 'ceac.state.gov') { location.href = home; return; }
  const status = document.querySelector('[id$="ucApplicationStatusView_lblStatus"]');
  if (status && status.textContent.trim()) {
    const text = document.body.innerText;
    const start = text.search(/(?:NON)?IMMIGRANT VISA APPLICATION\s+[A-Za-z][A-Za-z ()/-]*\s+Application ID/i);
    location.href = home + '/result/' + encodeURIComponent(start < 0 ? '' : text.slice(start, start + 1600));
    return;
  }
  const post = document.querySelector('#Location_Dropdown');
  const option = post && Array.from(post.options).find(o => o.text.toUpperCase().includes(details.location));
  if (option) post.value = option.value;
  for (const [id, value] of [['Visa_Case_Number', details.caseNumber], ['Passport_Number', details.passport], ['Surname', details.surname]]) {
    const field = document.getElementById(id);
    if (field) field.value = value;
  }
  const code = document.querySelector('input[name$="$Captcha"]');
  if (code) code.focus();
}
export function bookmarklet(details, origin) {
  return `javascript:${encodeURIComponent(`(${helper})(${JSON.stringify(details)},${JSON.stringify(`${origin}/#visa`)})`)}`;
}

/** A daily calendar reminder at a local wall-clock time, as an iCalendar file. */
export function reminderFile(time, origin, now = new Date()) {
  const [hour, minute] = time.split(':');
  const day = localDay(now).replaceAll('-', '');
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//zbao.art//Visa//ZH', 'BEGIN:VEVENT',
    'UID:visa-daily@zbao.art', `DTSTAMP:${stamp}`, `DTSTART:${day}T${hour}${minute}00`, 'DURATION:PT5M',
    'RRULE:FREQ=DAILY', 'SUMMARY:查美签状态', `URL:${origin}/#visa`, `DESCRIPTION:${origin}/#visa`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:查美签状态', 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
