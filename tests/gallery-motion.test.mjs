import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAST_ROW_STRETCH, justify } from '../lib/gallery-layout.mjs';
import { commitChange, discardPhoto, newCycle, planChange, startRotation } from '../lib/gallery-rotation.mjs';

const metrics = { width: 1000, rowHeight: 200, gapX: 10, gapY: 30, caption: 20 };
const ratios = [1.5, 2 / 3, 1.5, 1, 16 / 9, 0.8, 2 / 3, 1.5, 2.4, 0.75, 1.5, 2 / 3];
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} vs ${b}`);
const rowsOf = boxes => {
  const rows = new Map();
  boxes.forEach((box, i) => rows.set(box.y, [...(rows.get(box.y) ?? []), { ...box, i }]));
  return [...rows.values()];
};

test('rows meet both edges at one height each, keep every proportion, and stack with caption space', () => {
  const { boxes, height } = justify(ratios, metrics);
  const rows = rowsOf(boxes);
  assert.ok(rows.length > 2);
  for (const [r, row] of rows.entries()) {
    for (const box of row) {
      near(box.height, row[0].height, `row ${r} height`);
      near(box.width / box.height, ratios[box.i], `print ${box.i} proportion`);
    }
    for (let k = 1; k < row.length; k++) near(row[k].x, row[k - 1].x + row[k - 1].width + metrics.gapX, `row ${r} gap`);
    if (r < rows.length - 1) {
      near(row[0].x, 0, `row ${r} left edge`);
      near(row.at(-1).x + row.at(-1).width, metrics.width, `row ${r} right edge`);
      near(rows[r + 1][0].y, row[0].y + row[0].height + metrics.caption + metrics.gapY, `row ${r + 1} top`);
    }
  }
  const last = boxes.at(-1);
  near(height, last.y + last.height + metrics.caption, 'height');
});

test('a print that nearly fits joins the row instead of being left alone and blown up', () => {
  // Three landscapes fill 920 of 1000; the portrait overflows, but a slightly shorter row is closer to 200 than a lone one.
  const { boxes } = justify([1.5, 1.5, 1.5, 2 / 3, 1.5, 1.5], metrics);
  assert.equal(boxes[3].y, boxes[0].y);
  near(boxes[3].height, (metrics.width - 3 * metrics.gapX) / (4.5 + 2 / 3), 'shared height');
  // Two wide panoramas fill 970; adding the portrait would shrink the row far more than leaving it out stretches it.
  const kept = justify([2.4, 2.4, 2 / 3, 1.5], metrics).boxes;
  assert.notEqual(kept[2].y, kept[0].y);
});

test('a short last row stops growing near the row height and is centred instead', () => {
  const { boxes } = justify([2.4, 2.4, 2 / 3], metrics);
  const lone = boxes[2];
  near(lone.height, metrics.rowHeight * LAST_ROW_STRETCH, 'lone height');
  near(lone.x, (metrics.width - lone.width) / 2, 'centred');
});

test('a change of shape leaves every row above the print before it exactly where it was', () => {
  const before = justify(ratios, metrics).boxes;
  const changed = ratios.with(6, 1.5);
  const after = justify(changed, metrics).boxes;
  // The changed print may join the row of the print before it, but nothing above that row moves.
  const rowStart = before.findIndex(box => box.y === before[5].y);
  assert.ok(rowStart > 0);
  assert.deepEqual(after.slice(0, rowStart), before.slice(0, rowStart));
  assert.notDeepEqual(after.slice(rowStart), before.slice(rowStart));
});

const photos = Array.from({ length: 30 }, (_, i) => 'photo-' + i);
const always = () => 'ready';

test('every print changes once per cycle into the longest-waiting photograph, never the same print twice running', () => {
  let rotation = startRotation(photos, 15);
  const order = [];
  for (let n = 0; n < 45; n++) {
    const { rotation: planned, change } = planChange(rotation, always);
    assert.equal(change.photo, planned.waiting[0]);
    rotation = commitChange(planned, change);
    order.push(change.index);
    if (n === 14) assert.deepEqual([...rotation.slots].sort(), photos.slice(15).sort()); // all fresh after one cycle
  }
  for (let start = 0; start < 45; start += 15) assert.deepEqual(order.slice(start, start + 15).sort((a, b) => a - b), [...Array(15).keys()]);
  for (let n = 1; n < 45; n++) assert.notEqual(order[n], order[n - 1]);
  assert.equal(new Set([...rotation.slots, ...rotation.waiting]).size, 30);
});

test('a hovered print keeps its place in line; a print nobody can see sits the cycle out', () => {
  const rotation = { ...startRotation(photos, 5), turns: [3, 1, 4, 0, 2] };
  const status = index => index === 3 ? 'wait' : index === 1 ? 'skip' : 'ready';
  const { rotation: planned, change } = planChange(rotation, status);
  assert.equal(change.index, 4);
  assert.deepEqual(planned.turns, [3, 4, 0, 2]);
  assert.deepEqual(commitChange(planned, change).turns, [3, 0, 2]);
  const idle = planChange(rotation, () => 'skip');
  assert.equal(idle.change, undefined);
  assert.deepEqual(idle.rotation.turns, []);
});

test('a new cycle never opens with the print that just changed', () => {
  for (let seed = 0; seed < 50; seed++) {
    let state = seed + 1;
    const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
    const order = newCycle(15, 7, random);
    assert.notEqual(order[0], 7);
    assert.deepEqual([...order].sort((a, b) => a - b), [...Array(15).keys()]);
  }
});

test('a photograph that fails to load leaves the queue, and an empty queue plans nothing', () => {
  let rotation = startRotation(photos.slice(0, 16), 15);
  rotation = discardPhoto(rotation, 'photo-15');
  assert.deepEqual(rotation.waiting, []);
  assert.equal(planChange(rotation, always).change, undefined);
});
