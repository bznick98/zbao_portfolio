// Refreshes the backup collection in data/unsplash-snapshot.json, which the home page uses only
// when /api/gallery cannot reach Unsplash. Photos already in the file keep their place and wording;
// the rest is filled with @zbao's most popular photographs. Edit the file by hand to curate it.
//   npm run gallery:curate
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { GALLERY_POOL, UNSPLASH_USER, fromUnsplash, unsplashKeys } from '../lib/gallery.mjs';

const file = new URL('../data/unsplash-snapshot.json', import.meta.url);
const current = JSON.parse(await readFile(file, 'utf8'));
for (const name of ['.env', '.env.local']) if (existsSync(name)) process.loadEnvFile(name);
const keys = unsplashKeys(process.env);
if (!keys.length) throw new Error('Set UNSPLASH_ACCESS_KEY (or VITE_UNSPLASH_ACCESS_KEY) in .env.local first.');

let photos;
for (const key of keys) {
  const response = await fetch(`https://api.unsplash.com/users/${UNSPLASH_USER}/photos?per_page=${GALLERY_POOL}&order_by=popular`, {
    headers: { Authorization: 'Client-ID ' + key, 'Accept-Version': 'v1' },
  });
  if (response.ok) { photos = await response.json(); break; }
}
if (!Array.isArray(photos)) throw new Error('Unsplash did not answer with any configured key.');

const byId = new Map(current.map(record => [record.id, record]));
for (const record of photos.map(fromUnsplash).filter(Boolean)) {
  if (byId.size >= GALLERY_POOL) break;
  if (!byId.has(record.id)) byId.set(record.id, Object.fromEntries(Object.entries(record).filter(([, v]) => v !== '')));
}
await writeFile(file, JSON.stringify([...byId.values()], null, 2) + '\n');
console.info(`Backup collection: ${byId.size} photographs (${byId.size - current.length} added).`);
