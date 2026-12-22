/**
 * @module
 * The stacking key every block and connector stores (#187, ADR-0070): a fractional index key, 1
 * to 64 base-62 digits (`0-9`, `A-Z`, `a-z`), compared as plain strings, so a key placed between
 * two others never needs either of them changed. Two items with the same key stack by their ids,
 * so every replica draws the same order. A read answers `""` for an item whose key is missing or
 * malformed, which stacks below every keyed item.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["An edit's z"] -->|"STACK_KEY: 1 to 64 digits"| STORED["Stored on the item"]
 *   STORED -->|"read: the key, or empty when malformed"| VIEW["STACK_KEY_VIEW"]
 * ```
 */
import { text } from "@notorious/validation";

/**
 * The base-62 digits of a stacking key, in the order they compare: the digits, then the capital
 * letters, then the small letters, as their character codes run.
 */
export const STACK_KEY_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * The longest stacking key.
 */
export const MAX_STACK_KEY = 64;

/**
 * A stacking key: 1 to 64 base-62 digits.
 */
export const STACK_KEY_PATTERN = /^[0-9A-Za-z]{1,64}$/;

/**
 * What a person or an agent reads when a key is refused.
 */
export const STACK_KEY_RULE = "a stacking key is 1 to 64 characters from 0-9, A-Z and a-z";

/**
 * A stacking key as an edit carries it.
 */
export const STACK_KEY = text({ max: MAX_STACK_KEY, pattern: STACK_KEY_PATTERN });

/**
 * A stacking key as a read answers it: the key, or `""` for an item that has none.
 */
export const STACK_KEY_VIEW = text({ max: MAX_STACK_KEY, pattern: /^[0-9A-Za-z]{0,64}$/ });

/**
 * What carries a stacking key: a block or a connector, whose ids are kept apart.
 */
export const STACKED_ITEMS = Object.freeze(["block", "connector"] as const);

/**
 * A block or a connector, as a `z` edit names what it restacks.
 */
export type StackedItem = (typeof STACKED_ITEMS)[number];

/**
 * Whether a value is a stacking key.
 */
export function isStackKey(value: unknown): value is string {
  return typeof value === "string" && STACK_KEY_PATTERN.test(value);
}
