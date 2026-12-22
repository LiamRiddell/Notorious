/**
 * @module
 * The random names: their length and alphabet, how far apart a run of them is, and counts that
 * are not whole numbers, are negative, NaN or past the platform's limit.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { MAX_RANDOM_BYTES, randomHex, randomLettersAndDigits } from "../module.ts";

Deno.test("randomHex: twice as many lower-case hex digits as bytes, different every time", () => {
  for (const count of [1, 6, 12, 16, 32]) {
    assert(new RegExp(`^[0-9a-f]{${count * 2}}$`).test(randomHex(count)), String(count));
  }
  const names = new Set(Array.from({ length: 500 }, () => randomHex(16)));
  assertEquals(names.size, 500);
});

Deno.test("randomLettersAndDigits: lower-case letters and digits only, different every time", () => {
  assert(/^[a-z0-9]{8}$/.test(randomLettersAndDigits(8)));
  const names = new Set(Array.from({ length: 500 }, () => randomLettersAndDigits(12)));
  assertEquals(names.size, 500);
  // Over many draws every character of the alphabet turns up.
  const seen = new Set(randomLettersAndDigits(20_000));
  assertEquals(seen.size, 36);
});

Deno.test("hostile counts are held to a whole number from 0 to the platform's limit", () => {
  assertEquals(randomHex(0), "");
  assertEquals(randomHex(-1), "");
  assertEquals(randomHex(Number.NaN), "");
  assertEquals(randomHex(2.9).length, 4);
  assertEquals(randomHex(Number.POSITIVE_INFINITY).length, MAX_RANDOM_BYTES * 2);
  assertEquals(randomLettersAndDigits(MAX_RANDOM_BYTES + 1).length, MAX_RANDOM_BYTES);
  for (const edge of NUMERIC_EDGES) {
    const length = randomHex(edge).length;
    assert(length % 2 === 0 && length <= MAX_RANDOM_BYTES * 2, String(edge));
    assert(randomLettersAndDigits(edge).length <= MAX_RANDOM_BYTES, String(edge));
  }
});
