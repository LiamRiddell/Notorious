/**
 * @module
 * Board schema step 2 to 3: fill `boxes` from each block's own map (ADR-0454). A board written
 * before #2111 kept each block's box as `x`, `y`, `w` and `h` on the block's own map; #2111 moved
 * the box into the `boxes` root (ADR-0414 §1) and #2175 stopped reading the block's map for one,
 * so such a board opened with every block at the origin, its text missing from search.
 *
 * A block that still holds its own numbers was never given a real box: a block added after #2111
 * writes `boxes` and no own numbers. So its own numbers are its place and size, and they win over
 * whatever `boxes` holds for it, which can only be what a move or a resize made while the box was
 * unread (a delta added to the origin: five blocks of one board held the same corner, -84, -11,
 * while their own maps held places 700 units apart, parity_23). The step writes `<id>` (`[x, y]`)
 * and `<id>.s` (`[w, h]`) from the block's own numbers, replacing any box there, and takes the
 * numbers off the block. A block with no own numbers keeps its box. A number that is not finite
 * or is past the board's limits is never copied and stays where it is, as does a box for a block
 * the board no longer holds.
 */
import { defineStep } from "../step.ts";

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

export default defineStep({
  id: "board003FillBoxesFromEachBlock",
  from: 2,
  to: 3,
  describe: "fill boxes from each block's own map",
  why: "A build that reads only schema 2 may still hold a board whose boxes sit on each block's " +
    "map; raising the number makes every build bring them into boxes once, so no block opens " +
    "at the origin or piled up with its text missing from search.",
  shapes: {},
  migrate: (view) => {
    const boxes = view.rootMap("boxes");
    // Sorted by id, so every replica writes the same keys in the same order.
    for (const block of view.items("blocks")) {
      const [x, y, w, h] = [block.get("x"), block.get("y"), block.get("w"), block.get("h")];
      const place = within(x, -MAX_COORDINATE, MAX_COORDINATE) &&
        within(y, -MAX_COORDINATE, MAX_COORDINATE);
      const size = within(w, 1, MAX_SIZE) && within(h, 1, MAX_SIZE);
      // The block's own numbers, in their limits, are the box (they replace one `boxes` holds)
      // and leave the block's map; a second run finds none and writes nothing.
      if (place) {
        boxes.drop(block.id);
        boxes.setDefault(block.id, [x, y]);
        block.drop("x");
        block.drop("y");
      }
      if (size) {
        boxes.drop(`${block.id}.s`);
        boxes.setDefault(`${block.id}.s`, [w, h]);
        block.drop("w");
        block.drop("h");
      }
    }
  },
});
