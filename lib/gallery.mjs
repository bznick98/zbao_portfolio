// Shared by the browser, the /api/gallery function and the curation script.
export const GALLERY_POOL = 30;
export const GALLERY_VISIBLE = 15;
export const UNSPLASH_USER = 'zbao';

const text = value => typeof value === 'string' ? value.trim() : '';
const imageHost = /^https:\/\/(?:images|plus)\.unsplash\.com\//;
const size = n => Number.isInteger(n) && n > 0;

/** Unsplash API photo → stored record, or undefined when it is not a usable @zbao photograph. */
export function fromUnsplash(photo) {
  if (photo?.user?.username !== UNSPLASH_USER || !/^[\w-]+$/.test(photo.id ?? '')) return;
  const raw = text(photo.urls?.raw);
  if (!imageHost.test(raw) || !size(photo.width) || !size(photo.height)) return;
  return {
    id: photo.id,
    src: raw + (raw.includes('?') ? '&' : '?') + 'auto=format&fit=max&w=1800&h=1800&q=80',
    width: photo.width, height: photo.height,
    alt: text(photo.alt_description), description: text(photo.description),
    location: text(photo.location?.name), published: text(photo.created_at).slice(0, 10),
  };
}

/** Stored record → what the page renders. */
export function present(record) {
  const title = text(record.description) || text(record.alt) || text(record.location);
  const year = /^\d{4}/.exec(text(record.published))?.[0];
  return {
    id: record.id, src: record.src, width: record.width, height: record.height,
    alt: text(record.alt) || title || 'Photograph by Zongnan Bao',
    caption: [title, year].filter(Boolean).join(', '),
  };
}

/** Guards anything that crosses the network before the page trusts it. */
export function isGalleryPhoto(photo) {
  return !!photo && /^[\w-]+$/.test(photo.id ?? '') && imageHost.test(photo.src ?? '')
    && size(photo.width) && size(photo.height) && typeof photo.alt === 'string' && typeof photo.caption === 'string';
}

export function unsplashKeys(env) {
  const names = ['UNSPLASH_ACCESS_KEY', ...['', '_1', '_2', '_3', '_4', '_5'].map(s => 'VITE_UNSPLASH_ACCESS_KEY' + s)];
  return [...new Set(names.map(name => text(env[name])).filter(Boolean))];
}

/** One random draw of up to GALLERY_POOL distinct photographs, trying each key until one answers. */
export async function fetchRandomPhotos(env, request = fetch) {
  for (const key of unsplashKeys(env)) {
    try {
      const response = await request(`https://api.unsplash.com/photos/random?username=${UNSPLASH_USER}&count=${GALLERY_POOL}`, {
        headers: { Authorization: 'Client-ID ' + key, 'Accept-Version': 'v1' },
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) continue;
      const result = await response.json();
      const unique = new Map();
      for (const item of Array.isArray(result) ? result : []) {
        const record = fromUnsplash(item);
        if (record) unique.set(record.id, present(record));
      }
      if (unique.size) return [...unique.values()].slice(0, GALLERY_POOL);
    } catch { /* Rate limited, offline or malformed: try the next key. */ }
  }
}
