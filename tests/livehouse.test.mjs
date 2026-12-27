import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptHouseFile, deriveHouseKey } from '../lib/livehouse-crypto.mjs';
import { packLiveHouse } from '../scripts/import-livehouse.mjs';

const page = Buffer.from('<!doctype html><div id="root"></div>private plan');

test('LiveHouse is packed so that only the password opens it, and an update replaces the old file', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'livehouse-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await packLiveHouse(page, 'first', folder);
  await assert.rejects(packLiveHouse(page, 'typing mistake', folder), /not the current password/);
  const buildId = await packLiveHouse(page, 'test-password', folder, true);
  assert.deepEqual((await readdir(folder)).sort(), [`${buildId}.bin`, 'release.json'].sort());
  const release = JSON.parse(await readFile(join(folder, 'release.json'), 'utf8')), file = await readFile(join(folder, `${buildId}.bin`));
  assert.equal(file.length, release.bytes);
  assert.ok(!file.includes('private plan'));
  const open = async password => Buffer.from(await decryptHouseFile(await deriveHouseKey(password, release.salt), file, release.iv, buildId, 'livehouse'));
  assert.deepEqual(await open('test-password'), page);
  await assert.rejects(open('wrong'));
});
test('the import refuses other files', async () => {
  await assert.rejects(packLiveHouse(Buffer.from('%PDF-'), 'x', '/nowhere'), /not a LiveHouse page/);
});
test('the public folder never holds an unencrypted LiveHouse', async () => {
  const folder = new URL('../public/livehouse/', import.meta.url);
  if (!existsSync(folder)) return;
  for (const name of await readdir(folder)) assert.match(name, /^(release\.json|[a-f0-9]{16}\.bin)$/);
});
