// Optional cloud copy of the Visa page's status history, opened with four random words.
// The words never leave the browser. They derive an address and an encryption key, so the server
// holds only unreadable data under an address it cannot turn back into words.

const encoder = new TextEncoder();
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

export const normaliseWords = text => text.toLowerCase().split(/[^a-z]+/).filter(Boolean).join(' ');

/** Four words from the EFF list of 7,776: about 51 bits, all from the browser's secure generator. */
export async function randomWords() {
  const list = Object.values((await import('diceware-wordlist-en-eff')).default).filter(word => /^[a-z]+$/.test(word));
  const limit = Math.floor(2 ** 32 / list.length) * list.length;
  const words = [];
  while (words.length < 4) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n < limit) words.push(list[n % list.length]);
  }
  return words.join(' ');
}

/** Marks an application without revealing it. The passport number is part of it, so that knowing only somebody's
 *  application number neither finds nor blocks their record. */
export async function caseMark({ caseNumber, passport }) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(`${caseNumber}|${passport}`), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('zbao.art/visa/case/v1'), iterations: 600_000 }, material, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}

/** The slow derivation makes guessing words expensive even for someone holding a copy of the database. */
export async function deriveAccess(words) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(normaliseWords(words)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('zbao.art/visa/v1'), iterations: 600_000 }, material, 512);
  const id = Array.from(new Uint8Array(bits, 0, 32), b => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.importKey('raw', new Uint8Array(bits, 32, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { id, key };
}

/** Only statuses and a masked application number go into the copy. */
export async function seal(access, { history, mask }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const record = { v: 1, mask, history: history.slice(0, 60).map(({ caseNumber, ...entry }) => entry) };
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, access.key, encoder.encode(JSON.stringify(record)));
  return `${base64(iv)}.${base64(cipher)}`;
}
export async function unseal(access, data) {
  const [iv, cipher] = data.split('.').map(bytes);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, access.key, cipher)));
}

/** Joins the histories of two devices. The same state seen on both becomes one entry. */
export function mergeHistory(one, two) {
  const merged = new Map();
  for (const entry of [...one, ...two]) {
    const id = `${entry.status}|${entry.updated}`;
    const seen = merged.get(id);
    merged.set(id, seen ? {
      ...seen, message: seen.message || entry.message, checks: Math.max(seen.checks, entry.checks),
      firstSeen: seen.firstSeen < entry.firstSeen ? seen.firstSeen : entry.firstSeen,
      lastSeen: seen.lastSeen > entry.lastSeen ? seen.lastSeen : entry.lastSeen,
    } : entry);
  }
  return [...merged.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}

/** Calls the store. A failure throws an error whose `status` is the HTTP status, or 0 when offline. */
export async function callStore(op, access, data, who) {
  let response;
  try {
    response = await fetch('/api/visa', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op, id: access.id, data, who }),
    });
  } catch { throw Object.assign(Error('offline'), { status: 0 }); }
  if (!response.ok) throw Object.assign(Error('store'), { status: response.status });
  return (await response.json()).data;
}
export async function storeEnabled() {
  try { return (await (await fetch('/api/visa')).json()).enabled === true; } catch { return false; }
}
