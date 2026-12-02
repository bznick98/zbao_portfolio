import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

const snapshot: { src: string; width: number; height: number; alt: string; description: string; published: string }[] =
  JSON.parse(readFileSync(new URL('../../data/unsplash-snapshot.json', import.meta.url), 'utf8'));

// A live draw of 30 in many shapes. `shapeOf` lets a test decide which shape each photograph has.
const shapes = [[1500, 1000], [1000, 1500], [1200, 1200], [1600, 900], [1000, 1250]];
const draw = (round: number, shapeOf = (i: number) => shapes[i % shapes.length]) => Array.from({ length: 30 }, (_, i) => {
  const [width, height] = shapeOf(i);
  const id = `live-${round}-${i}`;
  return { id, src: `https://images.unsplash.com/${id}?w=${width}&h=${height}`, width, height, alt: `Live photograph ${round}-${i}`, caption: `Live ${round}-${i}, 2026` };
});

// Images are drawn locally from their documented sizes, so the suite needs neither credentials nor CDN access.
test.beforeEach(async ({ page }) => {
  await page.route('https://images.unsplash.com/**', async route => {
    const url = new URL(route.request().url());
    const photo = snapshot.find(p => p.src === url.href)
      ?? (url.pathname.startsWith('/live-') && { width: url.searchParams.get('w'), height: url.searchParams.get('h') });
    if (!photo) throw new Error('Unexpected image ' + url.href);
    await route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${photo.width}" height="${photo.height}"/>` });
  });
  // Unless a test serves a live draw, Unsplash is unreachable and the page must use the backup.
  await page.route('**/api/gallery', route => route.fulfill({ status: 503, json: { error: 'unavailable' } }));
});

async function serveLiveDraws(page: Page, shapeOf?: (i: number) => number[]) {
  let round = 0;
  await page.route('**/api/gallery', route => route.fulfill({ json: { source: 'live', photos: draw(++round, shapeOf) } }));
  return () => round;
}

const frames = (page: Page) => page.locator('.photo-tile').evaluateAll(tiles => tiles.map(tile => {
  const { left, top, width, height } = tile.getBoundingClientRect();
  return [left, top, width, height].map(Math.round);
}));
const current = (page: Page) => page.locator('.photo-tile img:not([aria-hidden])');
const alts = (page: Page) => current(page).evaluateAll((images: HTMLImageElement[]) => images.map(img => img.alt));
const motion = (page: Page) => page.locator('.photo-sequence').evaluate(sequence =>
  sequence.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length);
const settled = (page: Page) => expect.poll(() => motion(page)).toBe(0);

// Every row but the last meets both edges; the last does too, or is centred. Prints in a row share one height.
async function expectJustifiedRows(page: Page) {
  const rows = await page.locator('.photo-sequence').evaluate(container => {
    const edge = container.getBoundingClientRect();
    const groups = new Map<number, DOMRect[]>();
    for (const tile of container.querySelectorAll('.photo-tile')) {
      const rect = tile.getBoundingClientRect();
      const row = Math.round(rect.top);
      groups.set(row, [...(groups.get(row) ?? []), rect]);
    }
    return [...groups.values()].map(row => ({ left: row[0].left - edge.left, right: edge.right - row.at(-1)!.right,
      spread: Math.max(...row.map(r => r.height)) - Math.min(...row.map(r => r.height)) }));
  });
  expect(rows.length).toBeGreaterThan(1);
  for (const [i, row] of rows.entries()) {
    expect(row.spread).toBeLessThan(1);
    if (i < rows.length - 1) expect([Math.abs(row.left), Math.abs(row.right)].every(d => d < 1)).toBe(true);
    else expect(Math.abs(row.left - row.right)).toBeLessThan(1);
  }
}

test('every visit draws 15 live prints from a fresh set of 30', async ({ page }) => {
  const draws = await serveLiveDraws(page);
  await page.goto('/');
  const prints = page.locator('.photo-tile img');
  await expect(page.locator('[data-gallery-source="live"]')).toBeVisible();
  await expect(prints).toHaveCount(15);
  await expect(prints.first()).toHaveAttribute('alt', 'Live photograph 1-0');
  await expectNativeFrame(prints);
  await expectJustifiedRows(page);
  await page.reload();
  await expect(prints.first()).toHaveAttribute('alt', 'Live photograph 2-0');
  await expect(prints).toHaveCount(15);
  expect(draws()).toBe(2);
});

test('on a phone every print takes its turn without the reader scrolling, and the cycle carries on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await serveLiveDraws(page);
  await page.goto('/');
  await expect(current(page)).toHaveCount(15);
  let shown = await alts(page);
  const changes: number[] = Array(15).fill(0);
  for (let turn = 0; turn < 16; turn++) {
    await page.clock.runFor(4000);
    await expect.poll(async () => (await alts(page)).filter((alt, i) => alt !== shown[i]).length).toBe(1);
    const now = await alts(page);
    now.forEach((alt, i) => { if (alt !== shown[i]) changes[i]++; });
    shown = now;
  }
  expect([...changes].sort()).toEqual([...Array(14).fill(1), 2]);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await settled(page);
  await expectJustifiedRows(page);
});

test('a print that changes shape glides the rows into a new layout and never stretches a photograph', async ({ page }) => {
  await page.clock.install();
  // Every print starts landscape and every waiting photograph is portrait, so the first change reshapes a frame.
  await serveLiveDraws(page, i => i < 15 ? [1500, 1000] : [1000, 1500]);
  await page.goto('/');
  await expect(current(page)).toHaveCount(15);
  await expectNativeFrame(current(page));
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const before = await frames(page);

  await page.clock.runFor(4000);
  const arriving = page.locator('.photo-tile img.is-arriving');
  await expect(arriving).toHaveCount(1);
  const incoming = await arriving.getAttribute('alt');
  const index = await page.locator('.photo-tile').evaluateAll(tiles => tiles.findIndex(tile => tile.querySelector('.is-arriving')));
  const print = page.locator('.gallery-print').nth(index);
  const tile = print.locator('.photo-tile');
  // Mid-change: the outgoing photograph stays underneath, both are cropped to the moving frame, and frames are in motion.
  await expect(tile.locator('img')).toHaveCount(2);
  await expect(tile.locator('img[aria-hidden="true"]')).toHaveAttribute('alt', '');
  expect(await tile.locator('img').evaluateAll(images => images.map(img => getComputedStyle(img).objectFit))).toEqual(['cover', 'cover']);
  const gliding = () => page.locator('.photo-sequence').evaluate(sequence =>
    sequence.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition && a.playState === 'running').length);
  expect(await gliding()).toBeGreaterThan(0);
  // Halfway through, the frames are still moving: the gallery's own changing height must not cut the glide short.
  await page.waitForTimeout(600);
  expect(await gliding()).toBeGreaterThan(0);

  await settled(page);
  await expect(tile.locator('img')).toHaveCount(1);
  await expect(tile).toHaveAccessibleName('Enlarge ' + incoming);
  await expect(print.locator('figcaption')).toHaveText(incoming!.replace('Live photograph', 'Live') + ', 2026');
  expect(await tile.evaluate(el => el.clientHeight > el.clientWidth)).toBe(true);
  await expectNativeFrame(current(page));
  await expectJustifiedRows(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const after = await frames(page);
  expect(after).not.toEqual(before);
  // The changed print may join the row of the print before it; every row above that one stays put.
  const rowTop = before[Math.max(0, index - 1)][1];
  before.forEach((frame, i) => { if (frame[1] < rowTop) expect(after[i]).toEqual(frame); });
});

test('prints above the screen keep their photographs, so nothing the reader is looking at gets pushed away', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await serveLiveDraws(page);
  await page.goto('/');
  await expect(current(page)).toHaveCount(15);
  await page.evaluate(() => {
    const prints = [...document.querySelectorAll('.gallery-print')];
    window.scrollTo({ top: prints[8].getBoundingClientRect().top + window.scrollY, behavior: 'instant' });
  });
  const scrolled = await page.evaluate(() => window.scrollY);
  const above = await page.locator('.gallery-print').evaluateAll(prints =>
    prints.flatMap((print, i) => print.getBoundingClientRect().bottom < 0 ? [i] : []));
  expect(above.length).toBeGreaterThan(2);
  const first = await alts(page);
  let shown = first;
  for (let turn = 0; turn < 10; turn++) {
    await page.clock.runFor(4000);
    await expect.poll(async () => (await alts(page)).filter((alt, i) => alt !== shown[i]).length).toBe(1);
    shown = await alts(page);
  }
  for (const i of above) expect(shown[i]).toBe(first[i]);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

test('reduced motion keeps the drawn prints still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await serveLiveDraws(page);
  await page.goto('/');
  const prints = page.locator('.photo-tile img');
  await expect(prints).toHaveCount(15);
  const shown = await prints.evaluateAll((images: HTMLImageElement[]) => images.map(img => img.alt));
  await page.clock.runFor(30_000);
  expect(await prints.evaluateAll((images: HTMLImageElement[]) => images.map(img => img.alt))).toEqual(shown);
});

async function expectNativeFrame(images: Locator) {
  for (const img of await images.all()) {
    await img.scrollIntoViewIfNeeded();
    const difference = await img.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      const box = el.getBoundingClientRect();
      return Math.abs(box.height - box.width * el.naturalHeight / el.naturalWidth);
    });
    expect(difference).toBeLessThan(1);
  }
}

test('when Unsplash is unavailable the backup reserves the proportions of each print and stays put across refreshes', async ({ page }) => {
  let release!: () => void;
  const slowImages = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://images.unsplash.com/**', async route => { await slowImages; await route.fallback(); });
  const direct: string[] = [];
  page.on('request', request => { if (new URL(request.url()).hostname === 'api.unsplash.com') direct.push(request.url()); });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const prints = page.locator('.photo-tile img');
  await expect(page.locator('[data-gallery-source="backup"]')).toBeAttached();
  await expect(prints).toHaveCount(Math.min(15, snapshot.length));
  await expect(prints.first()).toBeVisible();
  const dimensions = () => prints.evaluateAll((images: HTMLImageElement[]) => images.map(img => {
    const { width, height } = img.getBoundingClientRect();
    return { src: img.getAttribute('src'), width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100 };
  }));
  const reserved = await dimensions();
  expect(reserved.length).toBeGreaterThan(2);
  expect(new Set(reserved.map(p => Math.round(p.width))).size).toBeGreaterThan(1);
  release();
  await expectNativeFrame(prints);
  expect(await dimensions()).toEqual(reserved);
  for (let i = 0; i < 2; i++) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(prints.first()).toBeVisible();
    expect(await dimensions()).toEqual(reserved);
  }
  expect(direct).toEqual([]); // access keys stay on the server
  await expectJustifiedRows(page);
  const captions = page.locator('.gallery-print figcaption');
  for (const [i, photo] of snapshot.slice(0, 15).entries()) await expect(captions.nth(i)).toHaveText(photo.description + ', ' + photo.published.slice(0, 4));
  await expect(page.locator('.gallery-more a')).toHaveAttribute('href', 'https://unsplash.com/@zbao');
  await expect(page.locator('footer a[aria-label="Unsplash"]')).toHaveAttribute('href', 'https://unsplash.com/@zbao');
  await expect(page.locator('.gallery-wordmark span')).toHaveText(['zongnan', 'BAo']);
});

test('an interrupted enlargement returns to the selected print, including after resize', async ({ page }) => {
  await page.goto('/');
  const source = page.getByRole('button', { name: 'Enlarge ' + snapshot[2].alt });
  await source.focus();
  await page.keyboard.press('Enter');
  const viewer = page.getByRole('dialog', { name: snapshot[2].alt });
  await expect(viewer).toBeVisible();
  const image = viewer.locator('img');
  await image.evaluate(el => {
    const motion = el.getAnimations()[0];
    if (!motion) throw new Error('Expected a thumbnail-to-viewer animation');
    motion.pause();
    motion.currentTime = 125;
  });
  await expectNativeFrame(image);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(source).toBeFocused();

  await source.click();
  await image.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await page.setViewportSize({ width: 790, height: 530 });
  await expectNativeFrame(image);
  await viewer.getByRole('button', { name: 'Close photograph' }).click();
  await expect(viewer).toHaveCount(0);
  await expect(source).toBeFocused();
});

test('reduced motion, menu navigation and preview images keep working', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Enlarge ' + snapshot[1].alt }).click();
  const viewer = page.getByRole('dialog', { name: snapshot[1].alt });
  expect(await viewer.locator('img').evaluate(img => img.getAnimations().length)).toBe(0);
  await viewer.getByRole('button', { name: 'Close photograph' }).click();
  await expect(viewer).toHaveCount(0);
  for (const [name, images] of [['About', '.updates-section img'], ['Blog', '.post-card img']]) {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('dialog', { name: 'Portfolio menu' }).getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expectNativeFrame(page.locator(images));
  }
});

test('navigating through the menu keeps the gallery on screen until the next page is ready', async ({ page }) => {
  let release!: () => void;
  const slowRoute = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/pages/Blog.tsx*', async route => { await slowRoute; await route.continue(); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Portfolio menu' });
  await menu.getByRole('link', { name: 'Blog', exact: true }).click();
  await expect(page).toHaveURL(/#blog$/);
  await expect(page.locator('.photo-sequence')).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  release();
  await expect(page.getByRole('heading', { name: 'Blog', exact: true })).toBeVisible();
});
