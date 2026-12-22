/**
 * Crockford's base32 alphabet, as used by ULIDs: no I, L, O or U.
 */
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A vault or document id: 26 characters of Crockford base32, sortable by creation time.
 */
export const ID_PATTERN = BOARD_ID_PATTERN;

/**
 * Makes a new id from the time and 80 random bits, in the ULID layout.
 */
export function newId(
  now: number = Date.now(),
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (buffer) =>
    crypto.getRandomValues(buffer),
): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 2 ** 48 - 1) {
    throw new ArgumentOutOfRangeError({
      message: "the time must fit in 48 bits",
      context: { argument: "now", limit: 2 ** 48 - 1 },
    });
  }
  let time = "";
  let remaining = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[remaining % 32] + time;
    remaining = Math.floor(remaining / 32);
  }
  const bytes = random(new Uint8Array(16));
  let rest = "";
  for (let i = 0; i < 16; i++) rest += ALPHABET[(bytes[i] ?? 0) % 32];
  return time + rest;
}
