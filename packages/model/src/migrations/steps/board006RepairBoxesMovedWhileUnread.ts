/**
 * @module
 * Board schema step 5 to 6: repair the boxes a board kept while they were unread (ADR-0454
 * addendum, parity_23). The first version of step 2 to 3 kept any box `boxes` held and took the
 * block's own `x`, `y`, `w` and `h` off, so a board moved while its boxes were unread (a build
 * between #2175 and the fixed step, where a move of a block with no box wrote its place as the
 * origin plus the move's delta) was saved with those boxes and without the numbers that held the
 * truth. The numbers are still in the board's history, in the state before that migration.
 *
 * For each block, the state just before the first migration that took the board past schema 2
 * says where the block's own map put it. When the block's box now is the box it had then (nobody
 * moved or resized it since) and it differs from those numbers, the numbers are written as its
 * box, as step 2 to 3 now does. A box someone changed since stays, a block with no numbers then
 * keeps its box, a number past the board's limits is never copied, and a board with no such
 * migration in its history (made after boxes, or its history thinned) is left as it is. A second
 * run finds every box at the numbers and writes nothing.
 */
import { defineStep } from "../step.ts";
import type { ItemView } from "../documentView.ts";

/**
 * How far from the origin a block's corner may be, as the board keeps it: frozen with the step.
 */
const MAX_COORDINATE = 1_000_000_000;

/**
 * The largest side a block may have, as the board keeps it: frozen with the step.
 */
const MAX_SIZE = 1_000_000;

/**
 * Whether `value` is a finite number from `low` to `high`.
 */
function within(value: unknown, low: number, high: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;
}

/**
 * Whether two box values are the same pair, or both missing.
 */
function sameBox(first: unknown, second: unknown): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

/**
 * Writes `value` as the box under `key` when the box is still what it was before the migration
 * (or there is none) and is not `value` already.
 */
function restore(
  boxes: ItemView,
  was: ItemView,
  key: string,
  value: readonly [number, number],
): void {
  const now = boxes.get(key);
  if (sameBox(now, value)) return;
  if (now !== undefined && !sameBox(now, was.get(key))) return;
  boxes.drop(key);
  boxes.setDefault(key, [...value]);
}

export default defineStep({
  id: "board006RepairBoxesMovedWhileUnread",
  from: 5,
  to: 6,
  describe: "repair boxes moved while unread",
  why: "A build that reads only schema 5 may still open a board whose blocks were saved piled in " +
    "one corner by the first version of the step to schema 3, and would draw them there and " +
    "write moves on top of those boxes; raising the number makes every build bring each block " +
    "back to the place and size its own map held once, so nothing is drawn or saved from the " +
    "wrong boxes.",
  shapes: {},
  migrate: (view) => {
    const earlier = view.before(2);
    if (earlier === null) return;
    const boxes = view.rootMap("boxes");
    const was = earlier.rootMap("boxes");
    const own = new Map(earlier.items("blocks").map((block) => [block.id, block]));
    // Sorted by id, so every replica writes the same keys in the same order.
    for (const block of view.items("blocks")) {
      const then = own.get(block.id);
      if (then === undefined) continue;
      const [x, y, w, h] = [then.get("x"), then.get("y"), then.get("w"), then.get("h")];
      if (
        within(x, -MAX_COORDINATE, MAX_COORDINATE) && within(y, -MAX_COORDINATE, MAX_COORDINATE)
      ) {
        restore(boxes, was, block.id, [x, y]);
      }
      if (within(w, 1, MAX_SIZE) && within(h, 1, MAX_SIZE)) {
        restore(boxes, was, `${block.id}.s`, [w, h]);
      }
    }
  },
});
