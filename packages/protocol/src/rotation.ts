/**
 * @module
 * A block's rotation, as it travels (ADR-0104): degrees clockwise about the block's center, kept
 * in (-180, 180]. Whether a kind turns at all is its block definition's to say
 * (`@notorious/model`); the protocol checks only the number. An edit may send any finite angle
 * within a million degrees, which the board turns into that range; a read answers 0 for a block
 * that stores none or one that is no finite number, which a hostile document may hold.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["add, rotate"] -->|"ROTATION: finite, within 1e6"| BOARD["normalizeRotation"]
 *   BOARD --> STORED["rotation, none for 0"]
 *   STORED -->|"readRotation: missing or not finite is 0"| VIEW["A block as read"]
 * ```
 */
import { number } from "@notorious/validation";

/**
 * The largest angle, either way, an edit may send. An angle past it is refused rather than
 * turned, so a hostile 1e308 never reaches the board's arithmetic.
 */
export const MAX_ROTATION_INPUT = 1e6;

/**
 * An angle as an edit gives it: a finite number of degrees, clockwise, within a million either
 * way; the board stores it turned into (-180, 180].
 */
export const ROTATION = number({
  min: -MAX_ROTATION_INPUT,
  max: MAX_ROTATION_INPUT,
  description: "Degrees clockwise about the block's center; stored from -180 (left out) to 180",
});

/**
 * An angle as a read gives it: from -180 to 180.
 */
export const ROTATION_VIEW = number({ min: -180, max: 180 });

/**
 * `degrees` turned into (-180, 180]: 180, -180 and 540 all read 180, 360 and -0 read 0. Anything
 * that is no finite number reads 0.
 */
export function normalizeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  let turned = degrees % 360;
  if (turned <= -180) turned += 360;
  else if (turned > 180) turned -= 360;
  return Object.is(turned, -0) ? 0 : turned;
}

/**
 * A stored rotation as a read answers it: the angle in (-180, 180], or 0 for none or anything
 * that is no finite number.
 */
export function readRotation(value: unknown): number {
  return typeof value === "number" ? normalizeRotation(value) : 0;
}
