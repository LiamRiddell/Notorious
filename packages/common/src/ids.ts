/**
 * @module
 * Random names every package shares: for a temporary file, a probe, a page path or a key. They
 * draw from the web platform's random source (`crypto.getRandomValues`), which the page, every
 * worker and the core all have, and never from `Math.random`.
 */
import { bytesToHex } from "./bytes.ts";

/**
 * The most random bytes one call may ask for: the web platform's limit for one draw.
 */
export const MAX_RANDOM_BYTES = 65_536;

/**
 * The letters a random name of letters and digits is made from: lower-case, so a name never
 * differs from another only in case on a disk that ignores case.
 */
const LETTERS_AND_DIGITS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * A count held to a whole number from 0 to the most one draw may take: a count that is not a
 * number reads as 0.
 */
function wholeCount(count: number): number {
  if (!(count > 0)) return 0;
  return Math.min(MAX_RANDOM_BYTES, Math.floor(count));
}

/**
 * Random bytes written as lower-case hex: `byteCount` bytes give twice as many digits.
 *
 * @param byteCount How many random bytes to draw; one that is not a whole number from 0 to
 *   {@link MAX_RANDOM_BYTES} is held to that range (NaN and negatives give the empty string).
 * @returns The hex digits, `0` to `9` and `a` to `f`.
 */
export function randomHex(byteCount: number): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(wholeCount(byteCount))));
}

/**
 * A random name of lower-case letters and digits, one random byte to each character.
 *
 * @param length How many characters; held like {@link randomHex}'s count.
 * @returns The name, each character `a` to `z` or `0` to `9`.
 */
export function randomLettersAndDigits(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(wholeCount(length)));
  let name = "";
  for (let index = 0; index < bytes.length; index++) {
    name += LETTERS_AND_DIGITS[(bytes[index] ?? 0) % LETTERS_AND_DIGITS.length] ?? "a";
  }
  return name;
}
