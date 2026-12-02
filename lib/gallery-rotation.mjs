// Which photograph is in which print, and whose turn it is to change. No DOM and no timers: the page
// asks for a plan, prepares the image, then commits it, and lays out whatever the slots hold.

/**
 * @template T
 * @typedef {{ slots: T[], waiting: T[], turns: number[], last: number }} Rotation
 *   slots: the photographs on the page, in order; waiting: the rest of the draw, least recently shown
 *   first; turns: the prints still to change in this cycle; last: the print that changed most recently.
 */
/**
 * @typedef {'ready' | 'wait' | 'skip'} TurnStatus
 *   ready: the print can change now; wait: not now, but keep its place in line (it is hovered);
 *   skip: it sits this cycle out (nobody would see it change).
 */
/**
 * @template T
 * @typedef {{ index: number, photo: T }} Change
 */

/**
 * @template T
 * @param {T[]} photos  the draw, in the order it should first appear
 * @param {number} visible  how many prints the page shows
 * @returns {Rotation<T>}
 */
export function startRotation(photos, visible) {
  return { slots: photos.slice(0, visible), waiting: photos.slice(visible), turns: [], last: -1 };
}

/**
 * Every print changes once per cycle, in a shuffled order that never begins with the print that just changed.
 * @param {number} count
 * @param {number} last
 * @param {() => number} random
 */
export function newCycle(count, last, random = Math.random) {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.length > 1 && order[0] === last) order.push(/** @type {number} */ (order.shift()));
  return order;
}

/**
 * The next print in line that can change, and the photograph that has waited longest. Any shape can
 * replace any other: the layout follows the photographs.
 * @template T
 * @param {Rotation<T>} rotation
 * @param {(index: number) => TurnStatus} status
 * @param {() => number} [random]
 * @returns {{ rotation: Rotation<T>, change?: Change<T> }}
 */
export function planChange(rotation, status, random = Math.random) {
  if (!rotation.waiting.length || !rotation.slots.length) return { rotation };
  let turns = rotation.turns.length ? rotation.turns : newCycle(rotation.slots.length, rotation.last, random);
  for (const index of [...turns]) {
    const verdict = status(index);
    if (verdict === 'skip') turns = turns.filter(turn => turn !== index);
    else if (verdict === 'ready') return { rotation: { ...rotation, turns }, change: { index, photo: rotation.waiting[0] } };
  }
  return { rotation: { ...rotation, turns } };
}

/**
 * Puts the photograph in its print; the one it replaces goes to the back of the queue.
 * @template T
 * @param {Rotation<T>} rotation
 * @param {Change<T>} change
 * @returns {Rotation<T>}
 */
export function commitChange(rotation, { index, photo }) {
  const outgoing = rotation.slots[index];
  return {
    slots: rotation.slots.map((current, i) => i === index ? photo : current),
    waiting: [...rotation.waiting.filter(waiting => waiting !== photo), outgoing],
    turns: rotation.turns.filter(turn => turn !== index),
    last: index,
  };
}

/**
 * Drops a photograph that failed to load from the queue.
 * @template T
 * @param {Rotation<T>} rotation
 * @param {T} photo
 * @returns {Rotation<T>}
 */
export function discardPhoto(rotation, photo) {
  return { ...rotation, waiting: rotation.waiting.filter(waiting => waiting !== photo) };
}
