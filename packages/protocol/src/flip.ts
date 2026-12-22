/**
 * @module
 * A block's flip, as it travels (#163, ADR-0218): whether it is mirrored across its vertical
 * center line (`flipX`, a horizontal flip) and across its horizontal one (`flipY`, a vertical
 * flip). Whether a kind flips at all is its block definition's to say (`@notorious/model`); the
 * protocol checks only that each is true or false. Each is stored only while true, so a block
 * never flipped and one flipped back store the same; a read answers true only for a stored
 * `true`, whatever else a hostile document holds.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["add, flip"] -->|"flipX, flipY: true or false"| BOARD["stored only when true"]
 *   BOARD -->|"readFlip: anything but true is false"| VIEW["A block as read"]
 * ```
 */
import { boolean, type Infer, oneOf } from "@notorious/validation";

/**
 * The two ways a selection flips: `horizontal` mirrors it across its vertical center line, left
 * becoming right, and `vertical` across its horizontal one, top becoming bottom.
 */
export const FLIP_AXES = Object.freeze(["horizontal", "vertical"] as const);

/**
 * One way a selection flips.
 */
export type FlipAxis = (typeof FLIP_AXES)[number];

/**
 * An axis as a command takes it: `horizontal` or `vertical`.
 */
export const FLIP_AXIS = oneOf(
  FLIP_AXES,
  "horizontal mirrors left and right, vertical mirrors top and bottom",
);

/**
 * One flag of a flip as an edit sends it: true mirrors the block that way, false takes it back.
 */
export const FLIP_FLAG = boolean("True to mirror the block that way, false to take it back");

/**
 * A flip flag as an edit sends it.
 */
export type FlipFlag = Infer<typeof FLIP_FLAG>;

/**
 * A stored flip flag as a read answers it: true only for a stored `true`, so a missing flag, one
 * a hostile document filled with anything else, and one turned off all read as not flipped.
 */
export function readFlip(value: unknown): boolean {
  return value === true;
}

/**
 * The flag a flip on `axis` turns over: `flipX` for a horizontal flip, `flipY` for a vertical one.
 */
export function flipField(axis: FlipAxis): "flipX" | "flipY" {
  return axis === "horizontal" ? "flipX" : "flipY";
}
