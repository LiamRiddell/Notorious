/**
 * @module
 * Making stacking keys (#187, ADR-0070). A key is a string of base-62 digits compared as plain
 * text. Any two different strings of the alphabet can be the bounds of a gap, a key an agent
 * chose included; when no key of at most 64 characters fits in a gap (two equal keys, or one
 * directly after the other such as `a` and `a0`), the answer is null and `placeRun` widens the
 * gap, giving the neighbors in the way new keys too, in their order, and never the rest of the
 * band.
 *
 * Keys above the top of a band and below its bottom are counted like whole numbers, so they stay
 * short however often items go to the front or the back: the first character says how many digits
 * follow (`V` one, `W` two, up to `z` with 36; below, `U` one, `T` two, down to `0` with 31), and
 * the next key above `Vz` is `W01`. Ten thousand moves to the front end at four characters.
 * Between two keys, a key is found digit by digit, and a run of them by halving the gap.
 *
 * ```mermaid
 * flowchart LR
 *   GAP{"Where is the gap?"} -->|"above the top"| AFTER["keyAfter: the next whole number"]
 *   GAP -->|"under the bottom"| BEFORE["keyBefore: the one before"]
 *   GAP -->|"between two keys"| HALVE["keysBetween: halve the gap"]
 *   AFTER & BEFORE & HALVE --> FIT{"Within 64 characters?"}
 *   FIT -->|"no"| WIDEN["placeRun: take in the neighbors,<br/>twice as many each time"]
 *   WIDEN --> GAP
 * ```
 */
import { MAX_STACK_KEY, STACK_KEY_DIGITS, type StackedItem } from "@notorious/protocol";

/**
 * How many digits a key's alphabet has.
 */
const BASE = STACK_KEY_DIGITS.length;

/**
 * The value of the first character of a key above the middle (`V`): one digit follows it, and
 * each character after it takes one digit more.
 */
const ABOVE_HEAD = STACK_KEY_DIGITS.indexOf("V");

/**
 * The value of the first character of a key below the middle (`U`): one digit follows it, and
 * each character before it takes one digit more.
 */
const BELOW_HEAD = ABOVE_HEAD - 1;

/**
 * The first key of an empty band.
 */
export const FIRST_STACK_KEY = "V1";

/**
 * The value of one digit, or -1 for a character that is no digit.
 */
function digitOf(character: string | undefined): number {
  return character === undefined ? -1 : STACK_KEY_DIGITS.indexOf(character);
}

/**
 * A key's leading whole number: its first character and the digits it counts, padded with `0`
 * or cut to their count. Null for a key that holds a character that is no digit there.
 */
function wholePart(key: string): { readonly head: number; readonly digits: number[] } | null {
  const head = digitOf(key[0]);
  if (head < 0) return null;
  const width = head >= ABOVE_HEAD ? head - ABOVE_HEAD + 1 : BELOW_HEAD - head + 1;
  const digits: number[] = [];
  for (let at = 1; at <= width; at++) {
    const digit = at < key.length ? digitOf(key[at]) : 0;
    if (digit < 0) return null;
    digits.push(digit);
  }
  return { head, digits };
}

/**
 * A whole number written back as a key.
 */
function keyOf(head: number, digits: readonly number[]): string {
  const written = digits.map((digit) => STACK_KEY_DIGITS.charAt(digit)).join("");
  return STACK_KEY_DIGITS.charAt(head) + written;
}

/**
 * The shortest whole-number key above `low` (null or empty for no bound): its whole number plus
 * one, carrying into one more digit when every digit is `z`. Null past the last whole number,
 * which takes 37 characters to reach, and for a bound that is no key.
 */
export function keyAfter(low: string | null): string | null {
  if (low === null || low === "") return FIRST_STACK_KEY;
  const whole = wholePart(low);
  if (whole === null) return null;
  // A key below the middle is under every key that starts at the middle.
  if (whole.head < ABOVE_HEAD) return FIRST_STACK_KEY;
  const digits = [...whole.digits];
  for (let at = digits.length - 1; at >= 0; at--) {
    const digit = digits[at] ?? 0;
    if (digit < BASE - 1) {
      digits[at] = digit + 1;
      return keyOf(whole.head, digits);
    }
    digits[at] = 0;
  }
  // Every digit was the last: the next head takes one digit more, counting from one.
  if (whole.head + 1 >= BASE) return null;
  return keyOf(whole.head + 1, [...digits, 1]);
}

/**
 * The shortest whole-number key below `high`: its whole number less one, borrowing into one more
 * digit when every digit is `0`. Null for a key with nothing below it this way (`0` and zeros),
 * and for a bound that is no key.
 */
export function keyBefore(high: string): string | null {
  const whole = wholePart(high);
  if (whole === null) return null;
  // A key at or above the middle is over every key that starts just below it.
  if (whole.head > BELOW_HEAD) return keyOf(BELOW_HEAD, [BASE - 1]);
  const digits = [...whole.digits];
  for (let at = digits.length - 1; at >= 0; at--) {
    const digit = digits[at] ?? 0;
    if (digit > 0) {
      digits[at] = digit - 1;
      return keyOf(whole.head, digits);
    }
    digits[at] = BASE - 1;
  }
  // Every digit was 0: the head before takes one digit more, each of them the last digit.
  if (whole.head === 0) return null;
  return keyOf(whole.head - 1, [...digits, BASE - 1]);
}

/**
 * A key that sorts strictly between `low` and `high`, at most 64 characters: the next whole
 * number above `low` when there is no `high`, the one before `high` when there is no `low`, and
 * otherwise a key found digit by digit, halfway where there is room. Null when there is no such
 * key, or when `low` does not sort before `high`.
 */
export function keyBetween(low: string | null, high: string | null): string | null {
  if (high === null) return keyAfter(low);
  if (low === null || low === "") return keyBefore(high);
  if (!(low < high)) return null;
  let prefix = "";
  let above: string | null = high;
  for (let at = 0; at < MAX_STACK_KEY; at++) {
    // -1 below means the lower bound has ended, so any digit here is above it; BASE above
    // means there is no upper bound left.
    const lowDigit = at < low.length ? digitOf(low[at]) : -1;
    const highDigit = above === null ? BASE : digitOf(above[at]);
    const brokenLow = at < low.length && lowDigit < 0;
    if (brokenLow || highDigit < 0 || lowDigit > highDigit) return null;
    // A digit strictly between the two, never 0, ends the key here.
    const lowest = Math.max(lowDigit + 1, 1);
    const highest = highDigit - 1;
    if (lowest <= highest) {
      return prefix + STACK_KEY_DIGITS.charAt(Math.floor((lowest + highest) / 2));
    }
    // No room at this place: keep the lower bound's digit (0 once it has ended) and go on.
    const kept = Math.max(lowDigit, 0);
    prefix += STACK_KEY_DIGITS.charAt(kept);
    if (kept < highDigit) above = null;
  }
  return null;
}

/**
 * `count` keys in order, each strictly between `low` and `high` (null for no bound) and between
 * each other; or null when they do not all fit within 64 characters. Above the top they are the
 * next whole numbers, below the bottom the ones before; between two keys they are spread evenly
 * by halving the gap, so 5,000 keys between two take a few characters more than the two.
 */
export function keysBetween(
  low: string | null,
  high: string | null,
  count: number,
): string[] | null {
  if (!Number.isSafeInteger(count) || count < 0) return null;
  if (high === null) return countedKeys(low ?? "", count, keyAfter);
  if (low === null || low === "") return countedKeys(high, count, keyBefore)?.reverse() ?? null;
  if (count === 0) return [];
  const middle = keyBetween(low, high);
  if (middle === null) return null;
  // The middle key, then the keys below it and above it, each half of what is left.
  const under = Math.floor((count - 1) / 2);
  const lower = keysBetween(low, middle, under);
  const upper = keysBetween(middle, high, count - 1 - under);
  return lower === null || upper === null ? null : [...lower, middle, ...upper];
}

/**
 * `count` keys made one from the last by `next`, starting from `from`; null when one is missing.
 */
function countedKeys(
  from: string,
  count: number,
  next: (key: string) => string | null,
): string[] | null {
  const keys: string[] = [];
  let last = from;
  for (let made = 0; made < count; made++) {
    const key = next(last);
    if (key === null || key.length > MAX_STACK_KEY) return null;
    keys.push(key);
    last = key;
  }
  return keys;
}

/**
 * One item of a band as `placeRun` reads it: its id, what it is and its key now.
 */
export interface KeyedItem {
  readonly id: string;
  readonly item: StackedItem;
  readonly z: string;
}

/**
 * The new keys a placement writes: the items placed, in the order given, and the neighbors that
 * had to make room, each with the key it takes.
 */
export interface Placement {
  readonly placed: readonly string[];
  readonly neighbors: readonly { readonly entry: KeyedItem; readonly z: string }[];
}

/**
 * Keys for `count` items placed, in order, into the gap of a band `entries` (sorted from the
 * bottom, without the items being placed) just under index `gap`: between `entries[gap - 1]` and
 * `entries[gap]`. When they do not fit there, the gap takes in its neighbors, one more on each
 * side, then twice as many each time, and those neighbors are given new keys too, keeping their
 * order. With the whole band taken in, the keys are counted from the first key, which fits.
 */
export function placeRun(entries: readonly KeyedItem[], gap: number, count: number): Placement {
  const at = Math.min(Math.max(Math.floor(gap), 0), entries.length);
  let widen = 0;
  for (;;) {
    const first = Math.max(at - widen, 0);
    const end = Math.min(at + widen, entries.length);
    const below = entries[first - 1]?.z ?? null;
    const above = entries[end]?.z ?? null;
    const before = entries.slice(first, at);
    const after = entries.slice(at, end);
    const keys = keysBetween(below, above, before.length + count + after.length);
    if (keys !== null) return splitPlacement(before, after, keys, count);
    // Nothing more to take in: the band cannot hold the run (never with keys this file made).
    if (first === 0 && end === entries.length) return { placed: [], neighbors: [] };
    widen = widen === 0 ? 1 : widen * 2;
  }
}

/**
 * The keys of a widened gap shared out: the neighbors under the run, the run, the neighbors above.
 */
function splitPlacement(
  before: readonly KeyedItem[],
  after: readonly KeyedItem[],
  keys: readonly string[],
  count: number,
): Placement {
  const neighbors = [
    ...before.map((entry, index) => ({ entry, z: keys[index] ?? entry.z })),
    ...after.map((entry, index) => ({
      entry,
      z: keys[before.length + count + index] ?? entry.z,
    })),
  ];
  return { placed: keys.slice(before.length, before.length + count), neighbors };
}
