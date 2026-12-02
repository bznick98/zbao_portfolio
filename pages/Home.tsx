import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { PhotoViewer, type PhotoSelection } from '../components/PhotoViewer';
import { GALLERY_VISIBLE, loadGallery, unsplashProfile, type GalleryPhoto } from '../data/gallery';
import { justify, type Box, type Metrics } from '../lib/gallery-layout.mjs';
import { commitChange, discardPhoto, planChange, startRotation, type Rotation, type TurnStatus } from '../lib/gallery-rotation.mjs';

// Three separate parts:
//  - lib/gallery-rotation.mjs decides which print changes next and into which photograph;
//  - lib/gallery-layout.mjs turns the photographs' proportions into justified rows;
//  - this page renders those rows and lets CSS glide every frame to its new place and size.
// Every few seconds one print changes, into a photograph of any shape. Its row re-justifies and the
// rows after it reflow, while both photographs stay cropped to the moving frame, never stretched.
// Prints above the screen sit their turn out so that nothing the reader is looking at is pushed away.
const FIRST_CHANGE = 4000;
const CHANGE_EVERY = 4000;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

async function ready(photo: GalleryPhoto) {
  const image = new Image();
  image.src = photo.src;
  await image.decode();
}

// Sizes live in CSS as registered custom properties, so the browser resolves them to pixels for us.
function readMetrics(sequence: HTMLElement): Metrics {
  const style = getComputedStyle(sequence);
  const px = (name: string, fallback: number) => {
    const value = parseFloat(style.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    width: sequence.clientWidth,
    rowHeight: px('--gallery-row', 240),
    gapX: px('--gallery-gap-x', 16),
    gapY: px('--gallery-gap-y', 32),
    caption: px('--gallery-caption', 28),
  };
}

const sameMetrics = (a: Metrics | null, b: Metrics) =>
  !!a && (Object.keys(b) as (keyof Metrics)[]).every(key => Math.abs(a[key] - b[key]) < 0.5);

export function Home() {
  const [slots, setSlots] = useState<GalleryPhoto[] | null>(null);
  const [source, setSource] = useState<'live' | 'backup'>();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  // True after a photograph changes, so the layout animates; false after a resize, so it snaps.
  const [flowing, setFlowing] = useState(false);
  const [selection, setSelection] = useState<PhotoSelection | null>(null);
  const sequence = useRef<HTMLDivElement>(null);
  const prints = useRef<(HTMLElement | null)[]>([]);
  const model = useRef<{ rotation: Rotation<GalleryPhoto> | null; open: boolean }>({ rotation: null, open: false });
  model.current.open = !!selection;

  useEffect(() => {
    let alive = true;
    loadGallery().then(result => {
      if (!alive) return;
      model.current.rotation = startRotation(result.photos, GALLERY_VISIBLE);
      setSource(result.source);
      setSlots(model.current.rotation.slots);
    });
    return () => { alive = false; };
  }, []);

  useLayoutEffect(() => {
    const element = sequence.current!;
    let last: Metrics | null = null;
    // The observer also fires while the gallery's own height animates; only a new width or sizing is a resize.
    const measure = () => {
      const next = readMetrics(element);
      if (sameMetrics(last, next)) return;
      last = next;
      setMetrics(next);
      setFlowing(false);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => slots && metrics && metrics.width > 0
    ? justify(slots.map(photo => photo.width / photo.height), metrics) : null, [slots, metrics]);

  const loaded = !!slots;
  useEffect(() => {
    if (!loaded) return;
    let busy = false;
    // A change can reflow the row of the print before it too, so both must be on or below the screen.
    const above = (print: HTMLElement | null | undefined) => !!print && print.getBoundingClientRect().bottom < 0;
    const status = (index: number): TurnStatus => {
      const print = prints.current[index];
      if (!print) return 'skip';
      if (print.matches(':hover, :focus-within')) return 'wait';
      return above(print) || above(prints.current[index - 1]) ? 'skip' : 'ready';
    };
    async function change() {
      const now = model.current;
      if (busy || !now.rotation || now.open || document.hidden || reducedMotion()) return;
      const plan = planChange(now.rotation, status);
      now.rotation = plan.rotation;
      const { change } = plan;
      if (!change) return;
      busy = true;
      try {
        await ready(change.photo);
      } catch {
        now.rotation = discardPhoto(now.rotation, change.photo);
        return;
      } finally { busy = false; }
      if (now.open || status(change.index) !== 'ready') return;
      now.rotation = commitChange(now.rotation, change);
      setFlowing(true);
      setSlots(now.rotation.slots);
    }
    let timer = window.setTimeout(function tick() {
      void change();
      timer = window.setTimeout(tick, CHANGE_EVERY);
    }, FIRST_CHANGE);
    return () => window.clearTimeout(timer);
  }, [loaded]);

  return (
    <section className="home-gallery" aria-label="Photography by Zongnan Bao" data-gallery-source={source}>
      <h1 className="gallery-wordmark" aria-label="Zongnan Bao"><span>zongnan</span><span>BAo</span></h1>
      <div ref={sequence} className={flowing ? 'photo-sequence is-flowing' : 'photo-sequence'} aria-busy={!layout}
        style={layout ? { height: layout.height } : undefined}>
        {layout && slots?.map((photo, index) => (
          <GalleryPrint key={index} photo={photo} box={layout.boxes[index]} eager={index < 2} first={index === 0}
            ref={element => { prints.current[index] = element; }}
            expanded={selection?.photo === photo}
            onOpen={(photo, origin) => setSelection({ photo, origin })} />
        ))}
      </div>
      <p className="gallery-more">More on <a href={unsplashProfile}>Unsplash</a></p>
      {selection && <PhotoViewer selection={selection} onClose={() => setSelection(null)} />}
    </section>
  );
}

interface PrintProps {
  photo: GalleryPhoto;
  box: Box;
  eager: boolean;
  first: boolean;
  expanded: boolean;
  ref: (element: HTMLElement | null) => void;
  onOpen: (photo: GalleryPhoto, origin: HTMLButtonElement) => void;
}

function GalleryPrint({ photo, box, eager, first, expanded, ref, onOpen }: PrintProps) {
  // The outgoing photograph stays underneath, fully opaque, until the new one has faded in over it.
  // Both are cropped to the frame (object-fit: cover) while it moves, so any change of shape stays undistorted.
  const [layers, setLayers] = useState([photo]);
  const initial = useRef(photo);
  useEffect(() => { setLayers(current => current.at(-1) === photo ? current : [current.at(-1)!, photo]); }, [photo]);
  const changed = photo !== initial.current;

  return (
    <figure className="gallery-print" ref={ref}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width } as CSSProperties}>
      <button className="photo-tile" type="button" aria-haspopup="dialog" aria-expanded={expanded}
        style={{ height: box.height }}
        aria-label={`Enlarge ${photo.alt}`} onClick={event => onOpen(photo, event.currentTarget)}>
        {layers.map(layer => {
          const arriving = layers.length > 1 && layer === photo;
          return <img key={layer.id} src={layer.src} alt={layer === photo ? layer.alt : ''} aria-hidden={layer !== photo || undefined}
            width={layer.width} height={layer.height} className={arriving ? 'is-arriving' : undefined}
            loading={eager ? 'eager' : 'lazy'} fetchPriority={first && !changed ? 'high' : 'auto'}
            onAnimationEnd={arriving ? () => setLayers([photo]) : undefined} />;
        })}
      </button>
      <figcaption key={photo.id} className={changed ? 'is-arriving' : undefined}>
        {photo.caption && <a href={`https://unsplash.com/photos/${photo.id}?utm_source=zbao_portfolio&utm_medium=referral`}
          title={photo.caption}>{photo.caption}</a>}
      </figcaption>
    </figure>
  );
}
