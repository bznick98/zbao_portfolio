// Encrypts the one-page LiveHouse build with the page's password.
// Usage: npm run livehouse:import -- <livehouse>/app/dist-demo/index.html [--new-password]
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { decryptHouseFile, deriveHouseKey, ITERATIONS } from '../lib/livehouse-crypto.mjs';

const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/livehouse');

/** Fails unless this password opens the page that is there now, so that a typing mistake locks nobody out. */
async function checkPassword(password, folder) {
  const release = JSON.parse(await readFile(path.join(folder, 'release.json'), 'utf8'));
  const key = await deriveHouseKey(password, release.salt);
  await decryptHouseFile(key, await readFile(path.join(folder, `${release.buildId}.bin`)), release.iv, release.buildId, 'livehouse')
    .catch(() => { throw Error('That is not the current password. Nothing was changed. Add --new-password to change it.'); });
}

export async function packLiveHouse(page, password, folder = target, newPassword = false) {
  if (!password) throw Error('A password is needed.');
  if (!page.subarray(0, 100).toString().toLowerCase().startsWith('<!doctype html>') || !page.includes('id="root"')) throw Error('That is not a LiveHouse page.');
  if (!newPassword && existsSync(path.join(folder, 'release.json'))) await checkPassword(password, folder);
  const buildId = randomBytes(8).toString('hex'), salt = randomBytes(16), iv = randomBytes(12);
  const key = await deriveHouseKey(password, salt, ['encrypt']);
  const file = Buffer.from(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`${buildId}/livehouse`) }, key, page));
  await mkdir(folder, { recursive: true });
  const old = (await readdir(folder)).filter(name => /^[a-f0-9]{16}\.bin$/.test(name));
  await writeFile(path.join(folder, `${buildId}.bin`), file);
  await writeFile(path.join(folder, 'release.json'), `${JSON.stringify({ schema: 1, buildId, iterations: ITERATIONS, salt: [...salt], iv: [...iv], bytes: file.length })}\n`);
  for (const name of old) await rm(path.join(folder, name));
  return buildId;
}

/** Asks twice in a terminal without showing what is typed; otherwise reads standard input. */
async function readPassword() {
  if (!process.stdin.isTTY) {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    return text.replace(/\r?\n$/, '');
  }
  const silent = new Writable({ write: (chunk, encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: silent, terminal: true });
  lines.on('SIGINT', () => process.exit(130));
  const ask = question => new Promise(resolve => { process.stdout.write(question); lines.question('', answer => { process.stdout.write('\n'); resolve(answer); }); });
  const first = await ask('LiveHouse password: '), second = await ask('The same password again: ');
  lines.close();
  if (first !== second) throw Error('The two passwords are different. Nothing was changed.');
  return first;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), [source] = args.filter(arg => !arg.startsWith('--'));
    if (!source) throw Error('Usage: npm run livehouse:import -- <livehouse>/app/dist-demo/index.html [--new-password]');
    const page = await readFile(source);
    console.log(`LiveHouse ${await packLiveHouse(page, await readPassword(), target, args.includes('--new-password'))} is encrypted in public/livehouse/.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
