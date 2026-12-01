import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PhotoViewer, type PhotoSelection } from '../components/PhotoViewer';
import { GALLERY_VISIBLE, loadGallery, unsplashProfile, type GalleryPhoto } from '../data/gallery';

// One visible print changes at a time, every few seconds, and only into a photograph of nearly the
// same shape: each frame keeps its proportions, so rows never reflow while someone is looking.
const FIRST_CHANGE = 7000;
const CHANGE_EVERY = 6000;
const SHAPE_TOLERANCE = 0.06;

interface Slot { ratio: number; photo: GalleryPhoto; changes: number }

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const fits = (photo: GalleryPhoto, ratio: number) => Math.abs(photo.width / photo.height / ratio - 1) <= SHAPE_TOLERANCE;
const shuffled = <T,>(items: T[]) => items.map(item => [Math.random(), item] as const).sort((a, b) => a[0] - b[0]).map(([, item]) => item);

async function ready(photo: GalleryPhoto) {
  const image = new Image();
  image.src = photo.src;
  await image.decode();
}

export function Home() {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [source, setSource] = useState<'live' | 'backup'>();
  const [selection, setSelection] = useState<PhotoSelection | null>(null);
  const prints = useRef<(HTMLElement | null)[]>([]);
  const state = useRef({ slots: [] as Slot[], waiting: [] as GalleryPhoto[], onScreen: new Set<number>(), last: -1, open: false });
  state.current.open = !!selection;

  useEffect(() => {
    let alive = true;
    loadGallery().then(result => {
      if (!alive) return;
      const shown = result.photos.slice(0, GALLERY_VISIBLE);
      state.current.waiting = result.photos.slice(GALLERY_VISIBLE);
      setSource(result.source);
      setSlots(shown.map(photo => ({ ratio: photo.width / photo.height, photo, changes: 0 })));
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => { if (slots) state.current.slots = slots; }, [slots]);

  // Which prints are actually on screen; the others are left alone.
  useEffect(() => {
    if (!slots?.length) return;
    const onScreen = state.current.onScreen;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const index = prints.current.indexOf(entry.target as HTMLElement);
        if (entry.isIntersecting) onScreen.add(index); else onScreen.delete(index);
      }
    }, { threshold: 0.6 });
    prints.current.forEach(print => print && observer.observe(print));
    return () => { observer.disconnect(); onScreen.clear(); };
  }, [slots?.length]);

  useEffect(() => {
    if (!slots?.length) return;
    let busy = false;
    async function change() {
      const now = state.current;
      if (busy || now.open || document.hidden || reducedMotion() || !now.waiting.length) return;
      const candidates = shuffled([...now.onScreen]).filter(index =>
        index !== now.last && !prints.current[index]?.matches(':hover, :focus-within'));
      for (const index of candidates) {
        const slot = now.slots[index];
        const next = slot && now.waiting.find(photo => fits(photo, slot.ratio));
        if (!next) continue;
        busy = true;
        try {
          await ready(next);
        } catch {
          now.waiting = now.waiting.filter(photo => photo !== next);
          return;
        } finally { busy = false; }
        // Least recently shown photographs come back first.
        if (now.open || now.slots[index] !== slot) return;
        now.waiting = [...now.waiting.filter(photo => photo !== next), slot.photo];
        now.last = index;
        setSlots(current => current && current.map((s, i) => i === index ? { ...s, photo: next, changes: s.changes + 1 } : s));
        return;
      }
    }
    let timer = window.setTimeout(function tick() {
      void change();
      timer = window.setTimeout(tick, CHANGE_EVERY);
    }, FIRST_CHANGE);
    return () => window.clearTimeout(timer);
  }, [slots?.length]);

  return (
    <section className="home-gallery" aria-label="Photography by Zongnan Bao" data-gallery-source={source}>
      <h1 className="gallery-wordmark" aria-label="Zongnan Bao"><span>zongnan</span><span>BAo</span></h1>
      <div className="photo-sequence" aria-busy={!slots}>
        {slots?.map((slot, index) => (
          <GalleryPrint key={index} slot={slot} eager={index < 2} first={index === 0}
            ref={element => { prints.current[index] = element; }}
            expanded={selection?.photo === slot.photo}
            onOpen={(photo, origin) => setSelection({ photo, origin })} />
        ))}
      </div>
      <p className="gallery-more">More on <a href={unsplashProfile}>Unsplash</a></p>
      {selection && <PhotoViewer selection={selection} onClose={() => setSelection(null)} />}
    </section>
  );
}

interface PrintProps {
  slot: Slot;
  eager: boolean;
  first: boolean;
  expanded: boolean;
  ref: (element: HTMLElement | null) => void;
  onOpen: (photo: GalleryPhoto, origin: HTMLButtonElement) => void;
}

function GalleryPrint({ slot, eager, first, expanded, ref, onOpen }: PrintProps) {
  const { photo, ratio, changes } = slot;
  // The outgoing photograph stays underneath, fully opaque, until the new one has faded in over it.
  const [layers, setLayers] = useState([photo]);
  useEffect(() => { setLayers(current => current.at(-1) === photo ? current : [current.at(-1)!, photo]); }, [photo]);

  return (
    <figure className="gallery-print" ref={ref} style={{ '--ratio': ratio } as CSSProperties}>
      <button className="photo-tile" type="button" aria-haspopup="dialog" aria-expanded={expanded}
        aria-label={`Enlarge ${photo.alt}`} onClick={event => onOpen(photo, event.currentTarget)}>
        {layers.map(layer => {
          const arriving = layers.length > 1 && layer === photo;
          return <img key={layer.id} src={layer.src} alt={layer === photo ? layer.alt : ''} aria-hidden={layer !== photo || undefined}
            width={layer.width} height={layer.height} className={arriving ? 'is-arriving' : undefined}
            loading={eager ? 'eager' : 'lazy'} fetchPriority={first && !changes ? 'high' : 'auto'}
            onAnimationEnd={arriving ? () => setLayers([photo]) : undefined} />;
        })}
      </button>
      {photo.caption && <figcaption key={photo.id} className={changes ? 'is-arriving' : undefined}>
        <a href={`https://unsplash.com/photos/${photo.id}?utm_source=zbao_portfolio&utm_medium=referral`}>{photo.caption}</a>
      </figcaption>}
    </figure>
  );
}
