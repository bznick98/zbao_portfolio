import { fetchRandomPhotos } from '../lib/gallery.mjs';

// The last successful draw on this warm instance. It bridges short Unsplash outages and rate
// limits so visitors keep seeing live photographs before the page falls back to the repo backup.
let recent;

export async function drawGallery(env = process.env, request = fetch) {
  const photos = await fetchRandomPhotos(env, request);
  if (photos) recent = photos;
  return photos ? { source: 'live', photos } : recent && { source: 'recent', photos: recent };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const result = await drawGallery().catch(() => undefined);
  return result ? res.status(200).json(result) : res.status(503).json({ error: 'Unsplash is unavailable.' });
}
