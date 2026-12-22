/**
 * @module
 * Byte helpers every package shares: bytes written as hex, and two byte arrays compared. Each
 * takes a `Uint8Array` and nothing else, so it stays monomorphic; a caller holding an
 * `ArrayBuffer` wraps it in a view first, which copies nothing.
 */

/**
 * The two hex digits of every byte, by the byte's value, worked out once.
 */
const HEX_DIGITS: readonly string[] = Array.from(
  { length: 256 },
  (_unused, value) => value.toString(16).padStart(2, "0"),
);

/**
 * Bytes as lower-case hexadecimal, two digits a byte, first byte first.
 *
 * @param bytes The bytes to write; an empty array gives the empty string.
 * @returns Twice as many characters as there are bytes, each `0` to `9` or `a` to `f`.
 */
export function bytesToHex(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index++) text += HEX_DIGITS[bytes[index] ?? 0] ?? "00";
  return text;
}

/**
 * Whether two byte arrays hold the same bytes, in the same order.
 *
 * Every byte is compared whatever differs first, so the time it takes says nothing about where two
 * arrays of the same length part: safe for a key check or a signature. Arrays of different lengths
 * are told apart at once, since their lengths are no secret.
 *
 * @param left One array.
 * @param right The other.
 * @returns True when the lengths match and every byte matches.
 */
export function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index++) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}
