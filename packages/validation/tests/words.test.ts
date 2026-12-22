/**
 * @module
 *
 * Tests of the words refusals are written with.
 */
import { assertEquals } from "@std/assert";
import { countOf } from "../src/words.ts";

Deno.test("countOf: one is singular, every other count is plural", () => {
  assertEquals(countOf(1, "item"), "1 item");
  assertEquals(countOf(0, "item"), "0 items");
  assertEquals(countOf(2, "byte"), "2 bytes");
  assertEquals(countOf(-1, "item"), "-1 items");
  assertEquals(countOf(1.5, "item"), "1.5 items");
  assertEquals(countOf(Number.MAX_SAFE_INTEGER, "character"), "9007199254740991 characters");
});
