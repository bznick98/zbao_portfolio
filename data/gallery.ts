import snapshot from './unsplash-snapshot.json';
import { GALLERY_POOL, GALLERY_VISIBLE, isGalleryPhoto, present } from '../lib/gallery.mjs';

export const unsplashProfile = 'https://unsplash.com/@zbao';
export { GALLERY_VISIBLE };

export interface GalleryPhoto {
  id: string;
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
}

/** Curated in the repo; shown only when /api/gallery cannot provide live photographs. */
export const backupGallery: GalleryPhoto[] = snapshot.map(present);

const patience = 3500;
type Draw = { source: 'live' | 'backup'; photos: GalleryPhoto[] };
let visit: Promise<Draw> | undefined;

/** One fresh random draw of up to 30 photographs per page load, or the backup if that fails. */
export function loadGallery() {
  return visit ??= drawForVisit();
}

async function drawForVisit(): Promise<Draw> {
  try {
    const response = await fetch('/api/gallery', { cache: 'no-store', signal: AbortSignal.timeout(patience) });
    if (!response.ok) throw new Error('Gallery unavailable');
    const { photos } = await response.json() as { photos?: unknown };
    const live = new Map<string, GalleryPhoto>();
    for (const photo of Array.isArray(photos) ? photos : []) if (isGalleryPhoto(photo)) live.set(photo.id, photo);
    if (!live.size) throw new Error('No photographs');
    // A short draw is topped up from the backup so the page and the rotation still have enough prints.
    for (const photo of backupGallery) if (live.size < GALLERY_POOL && !live.has(photo.id)) live.set(photo.id, photo);
    return { source: 'live', photos: [...live.values()] };
  } catch {
    return { source: 'backup', photos: backupGallery };
  }
}
