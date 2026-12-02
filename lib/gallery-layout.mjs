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

/**
 * Rows fill greedily at the aimed height, then stretch so their prints meet both edges at one shared
 * height (the same result as the flex layout this replaced).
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
    while (end < ratios.length && natural + gapX + ratios[end] * rowHeight <= width) natural += gapX + ratios[end++] * rowHeight;
    const row = ratios.slice(start, end);
    const sum = row.reduce((total, ratio) => total + ratio, 0);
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
