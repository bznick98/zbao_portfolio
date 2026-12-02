import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

const snapshot: { src: string; width: number; height: number; alt: string; description: string; published: string }[] =
  JSON.parse(readFileSync(new URL('../../data/unsplash-snapshot.json', import.meta.url), 'utf8'));

// A live draw of 30 in two shapes, so every print has same-shape replacements waiting.
const draw = (round: number) => Array.from({ length: 30 }, (_, i) => {
  const [width, height] = i % 3 ? [1500, 1000] : [1000, 1500];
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

async function serveLiveDraws(page: Page) {
  let round = 0;
  await page.route('**/api/gallery', route => route.fulfill({ json: { source: 'live', photos: draw(++round) } }));
  return () => round;
}

const frames = (page: Page) => page.locator('.photo-tile').evaluateAll(tiles => tiles.map(tile => {
  const { left, top, width, height } = tile.getBoundingClientRect();
  return [left, top, width, height].map(Math.round);
}));

test('every visit draws 15 live prints from a fresh set of 30', async ({ page }) => {
  const draws = await serveLiveDraws(page);
  await page.goto('/');
  const prints = page.locator('.photo-tile img');
  await expect(page.locator('[data-gallery-source="live"]')).toBeVisible();
  await expect(prints).toHaveCount(15);
  await expect(prints.first()).toHaveAttribute('alt', 'Live photograph 1-0');
  await expectNativeFrame(prints);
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
  const current = page.locator('.photo-tile img:not([aria-hidden])');
  await expect(current).toHaveCount(15);
  const alts = () => current.evaluateAll((images: HTMLImageElement[]) => images.map(img => img.alt));
  let shown = await alts();
  const changes: number[] = Array(15).fill(0);
  for (let turn = 0; turn < 16; turn++) {
    await page.clock.runFor(turn ? 4000 : 5000);
    await expect.poll(async () => (await alts()).filter((alt, i) => alt !== shown[i]).length).toBe(1);
    const now = await alts();
    now.forEach((alt, i) => { if (alt !== shown[i]) changes[i]++; });
    shown = now;
  }
  expect([...changes].sort()).toEqual([...Array(14).fill(1), 2]);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('a print develops into a same-shape photograph without moving any frame', async ({ page }) => {
  await page.clock.install();
  await serveLiveDraws(page);
  await page.goto('/');
  const prints = page.locator('.photo-tile img:not([aria-hidden])');
  await expect(prints).toHaveCount(15);
  await expectNativeFrame(prints);
  const before = await frames(page);
  const shown = await prints.evaluateAll((images: HTMLImageElement[]) => images.map(img => img.alt));

  await page.clock.runFor(7500);
  const arriving = page.locator('.photo-tile img.is-arriving');
  await expect(arriving).toHaveCount(1);
  const incoming = await arriving.getAttribute('alt');
  const print = page.locator('.gallery-print').nth(await page.locator('.photo-tile').evaluateAll(tiles =>
    tiles.findIndex(tile => tile.querySelector('.is-arriving'))));
  const tile = print.locator('.photo-tile');
  expect(await tile.locator('img').count()).toBe(2); // the outgoing print stays underneath during the fade
  expect(shown).not.toContain(incoming);
  expect(Number(incoming!.split('-').at(-1)) % 3 === 0).toBe(await tile.evaluate(el => el.clientHeight > el.clientWidth));
  expect(await frames(page)).toEqual(before);

  await expect(arriving).toHaveCount(0);
  await expect(tile.locator('img')).toHaveCount(1);
  await expect(tile).toHaveAccessibleName('Enlarge ' + incoming);
  await expect(print.locator('figcaption')).toHaveText(incoming!.replace('Live photograph', 'Live') + ', 2026');
  expect(await frames(page)).toEqual(before);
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
    return { src: img.getAttribute('src'), width, height };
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
  const rows = await page.locator('.photo-sequence').evaluate(container => {
    const edge = container.getBoundingClientRect();
    const groups = new Map<number, DOMRect[]>();
    for (const img of container.querySelectorAll('img')) {
      const rect = img.getBoundingClientRect();
      const row = Math.round(rect.top);
      groups.set(row, [...(groups.get(row) ?? []), rect]);
    }
    return [...groups.values()].map(row => [row[0].left - edge.left, row.at(-1)!.right - edge.right,
      Math.max(...row.map(r => r.height)) - Math.min(...row.map(r => r.height))]);
  });
  for (const row of rows) for (const difference of row) expect(Math.abs(difference)).toBeLessThan(1);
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
