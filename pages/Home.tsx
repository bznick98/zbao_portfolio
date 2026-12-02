import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PhotoViewer, type PhotoSelection } from '../components/PhotoViewer';
import { GALLERY_VISIBLE, loadGallery, unsplashProfile, type GalleryPhoto } from '../data/gallery';

// Every few seconds one print changes, wherever the reader has scrolled. Prints take turns in a
// shuffled cycle, so each of the 15 changes about once a minute and none is skipped. A print only
// changes into a photograph of nearly the same shape: frames keep their proportions and rows never reflow.
const FIRST_CHANGE = 5000;
const CHANGE_EVERY = 4000;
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
  const state = useRef({ slots: [] as Slot[], waiting: [] as GalleryPhoto[], turns: [] as number[], open: false });
  state.current.open = !!selection;

  useEffect(() => {
    let alive = true;
    loadGallery().then(result => {
      if (!alive) return;
      // Photographs with a same-shape partner in the draw go up first, so every frame can change.
      const { photos } = result;
      const partnered = (photo: GalleryPhoto) => photos.some(other => other !== photo && fits(other, photo.width / photo.height));
      const ordered = [...photos.filter(partnered), ...photos.filter(photo => !partnered(photo))];
      const shown = ordered.slice(0, GALLERY_VISIBLE);
      state.current.waiting = ordered.slice(GALLERY_VISIBLE);
      setSource(result.source);
      setSlots(shown.map(photo => ({ ratio: photo.width / photo.height, photo, changes: 0 })));
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => { if (slots) state.current.slots = slots; }, [slots]);

  useEffect(() => {
    if (!slots?.length) return;
    let busy = false;
    // The next prints in line; a fresh shuffle starts when the cycle runs out, never with the print just changed.
    function nextTurns(count: number, last?: number) {
      const order = shuffled(Array.from({ length: count }, (_, i) => i));
      if (order.length > 1 && order[0] === last) order.push(order.shift()!);
      return order;
    }
    async function change() {
      const now = state.current;
      if (busy || now.open || document.hidden || reducedMotion() || !now.waiting.length) return;
      if (!now.turns.length) now.turns = nextTurns(now.slots.length);
      // A hovered or focused print keeps its place in line; one with nothing of its shape waiting sits this cycle out.
      for (const index of [...now.turns]) {
        const slot = now.slots[index];
        const next = slot && now.waiting.find(photo => fits(photo, slot.ratio));
        if (!next) { now.turns = now.turns.filter(turn => turn !== index); continue; }
        if (prints.current[index]?.matches(':hover, :focus-within')) continue;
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
        now.turns = now.turns.filter(turn => turn !== index);
        if (!now.turns.length) now.turns = nextTurns(now.slots.length, index);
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
