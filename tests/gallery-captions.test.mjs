import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { GALLERY_POOL, fetchRandomPhotos, fromUnsplash, isGalleryPhoto, present } from '../lib/gallery.mjs';

const snapshot = JSON.parse(await readFile(new URL('../data/unsplash-snapshot.json', import.meta.url), 'utf8'));
const sample = {
  id: 'test-photo', user: { username: 'zbao' }, width: 1200, height: 800,
  urls: { raw: 'https://images.unsplash.com/photo-fixture?ixid=abc' },
  description: 'Convict Lake', alt_description: 'Mountains at dusk', created_at: '2021-11-28T12:00:00Z',
};
const drawOf = n => Array.from({ length: n }, (_, i) => ({ ...sample, id: 'photo-' + i }));

test('the backup collection holds distinct, dated, valid photographs', () => {
  const backup = snapshot.map(present);
  assert.equal(new Set(backup.map(p => p.id)).size, backup.length);
  assert.ok(backup.length >= 10);
  for (const photo of backup) {
    assert.ok(isGalleryPhoto(photo), photo.id);
    assert.match(photo.caption, /, 20\d{2}$/);
  }
});

test('live photographs are sized for print, captioned with their year, and filtered to @zbao', async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push([url, options.headers.Authorization]);
    return Response.json([sample, sample, { ...sample, id: 'other', user: { username: 'other' } },
      { ...sample, id: 'second', description: '', created_at: null }]);
  };
  const photos = await fetchRandomPhotos({ UNSPLASH_ACCESS_KEY: 'k' }, request);
  assert.deepEqual(calls, [[`https://api.unsplash.com/photos/random?username=zbao&count=${GALLERY_POOL}`, 'Client-ID k']]);
  assert.deepEqual(photos.map(p => p.caption), ['Convict Lake, 2021', 'Mountains at dusk']);
  assert.equal(photos[0].src, 'https://images.unsplash.com/photo-fixture?ixid=abc&auto=format&fit=max&w=1800&h=1800&q=80');
  assert.equal(fromUnsplash({ ...sample, urls: { raw: 'https://evil.example/x.jpg' } }), undefined);
});

test('a rejected key falls through to the next distinct key', async () => {
  const used = [];
  const request = async (_, options) => {
    used.push(options.headers.Authorization);
    return options.headers.Authorization === 'Client-ID bad' ? new Response(null, { status: 401 }) : Response.json(drawOf(40));
  };
  const photos = await fetchRandomPhotos({ VITE_UNSPLASH_ACCESS_KEY: 'bad', VITE_UNSPLASH_ACCESS_KEY_1: 'bad', VITE_UNSPLASH_ACCESS_KEY_2: 'good' }, request);
  assert.deepEqual(used, ['Client-ID bad', 'Client-ID good']);
  assert.equal(photos.length, GALLERY_POOL);
});

test('the API serves its last live draw through an outage, then reports failure so the page uses the backup', async () => {
  const { drawGallery } = await import('../api/gallery.mjs?fresh=' + Date.now());
  const env = { UNSPLASH_ACCESS_KEY: 'k' };
  assert.equal(await drawGallery({}, () => assert.fail('no key, no request')), undefined);
  const live = await drawGallery(env, async () => Response.json(drawOf(3)));
  assert.equal(live.source, 'live');
  const recent = await drawGallery(env, async () => new Response(null, { status: 429 }));
  assert.deepEqual(recent, { source: 'recent', photos: live.photos });
});
