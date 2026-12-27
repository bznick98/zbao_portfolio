import { ITERATIONS, deriveHouseKey, decryptHouseFile } from './livehouse-crypto.mjs';

export class HousePasswordError extends Error {}

type Release = { schema: number; buildId: string; iterations: number; salt: number[]; iv: number[]; bytes: number };
const byteArray = (value: unknown, size: number) => Array.isArray(value) && value.length === size && value.every(n => Number.isInteger(n) && n >= 0 && n <= 255);

/** Downloads LiveHouse and decrypts it in this browser. The result is one complete HTML page. */
export async function unlockLiveHouse(password: string, signal: AbortSignal): Promise<string> {
  if (!crypto.subtle) throw new Error('Please use HTTPS and a current browser to open this page.');
  const response = await fetch('/livehouse/release.json', { signal, cache: 'no-cache' });
  // A missing file is answered with the site's own page in development, so check the type too.
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('LiveHouse is unavailable. Please try again later.');
  const release: Release = await response.json();
  if (release?.schema !== 1 || !/^[a-f0-9]{16}$/.test(release.buildId) || release.iterations !== ITERATIONS || !byteArray(release.salt, 16) || !byteArray(release.iv, 12)) throw new Error('LiveHouse could not be read. Please refresh.');
  const [key, file] = await Promise.all([
    deriveHouseKey(password, release.salt),
    fetch(`/livehouse/${release.buildId}.bin`, { signal }).then(r => { if (!r.ok) throw new Error('Download interrupted. Please try again.'); return r.arrayBuffer(); }),
  ]);
  if (file.byteLength !== release.bytes) throw new Error('Download incomplete. Please try again.');
  try {
    const page = await decryptHouseFile(key, file, release.iv, release.buildId, 'livehouse');
    signal.throwIfAborted();
    return new TextDecoder().decode(page);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OperationError') throw new HousePasswordError('That password didn’t open the door. Try again.');
    throw error;
  }
}
