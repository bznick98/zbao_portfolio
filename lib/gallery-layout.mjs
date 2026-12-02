// Justified rows for the home gallery, computed from aspect ratios alone so the page can lay out
// every print before any image loads, and animate between two layouts when a photograph changes.

/**
 * @typedef {{ width: number, rowHeight: number, gapX: number, gapY: number, caption: number }} Metrics
 *   width: container width; rowHeight: the height a row aims for before it is stretched to both
 *   edges; caption: the fixed space under each image for its one-line caption.
 * @typedef {{ x: number, y: number, width: number, height: number }} Box  The image area of one print.
 * @typedef {{ boxes: Box[], height: number }} Layout
 */

/** A short last row may stretch to this multiple of the row height; beyond it, the row is centred instead. */
export const LAST_ROW_STRETCH = 1.3;

/** How far a row's height strays from the aimed height, the same for twice as tall as for half as tall. */
const strain = (height, rowHeight) => Math.abs(Math.log(height / rowHeight));

/**
 * Rows fill at the aimed height, then stretch so their prints meet both edges at one shared height.
 * The first print that does not fit still joins the row when shrinking the row to take it strays less
 * from the aimed height than stretching the row without it, so a narrow print is not left alone and
 * blown up to the full width. A row depends only on its own prints and the one after it, so a change
 * of shape moves nothing above the row of the print before the changed one.
 * @param {number[]} ratios  width / height of each print, in order
 * @param {Metrics} metrics
 * @returns {Layout}
 */
export function justify(ratios, { width, rowHeight, gapX, gapY, caption }) {
  /** @type {Box[]} */
  const boxes = [];
  let y = 0;
  for (let start = 0; start < ratios.length;) {
    let end = start + 1;
    let natural = ratios[start] * rowHeight;
    let sum = ratios[start];
    while (end < ratios.length && natural + gapX + ratios[end] * rowHeight <= width) {
      natural += gapX + ratios[end] * rowHeight;
      sum += ratios[end++];
    }
    if (end < ratios.length) {
      const without = (width - gapX * (end - start - 1)) / sum;
      const including = (width - gapX * (end - start)) / (sum + ratios[end]);
      if (strain(including, rowHeight) < strain(without, rowHeight)) sum += ratios[end++];
    }
    const row = ratios.slice(start, end);
    const gaps = gapX * (row.length - 1);
    let height = (width - gaps) / sum;
    if (end === ratios.length) height = Math.min(height, rowHeight * LAST_ROW_STRETCH);
    let x = (width - sum * height - gaps) / 2;
    for (const ratio of row) {
      boxes.push({ x, y, width: ratio * height, height });
      x += ratio * height + gapX;
    }
    y += height + caption + gapY;
    start = end;
  }
  return { boxes, height: Math.max(0, y - gapY) };
}
