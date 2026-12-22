import { assertEquals, assertThrows } from "@std/assert";
import { seededRandom } from "@notorious/model";
import { itemAt, percentile, pick, roundToTenth } from "../sampling.ts";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

Deno.test("percentile: picks the sample at or above the rank, NaN with no samples", () => {
  const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assertEquals([percentile(sorted, 50), percentile(sorted, 95), percentile(sorted, 100)], [
    5,
    10,
    10,
  ]);
  assertEquals([percentile(sorted, 0), percentile(sorted, -5), percentile(sorted, 500)], [
    1,
    1,
    10,
  ]);
  assertEquals(percentile([], 95), Number.NaN);
  assertEquals(percentile([7], 50), 7);
});

Deno.test("itemAt: the item at an index, refused by name anywhere else", () => {
  assertEquals(itemAt(["a", "b"], 1, "block"), "b");
  for (const index of [-1, 2, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(
      () => itemAt(["a", "b"], index, "block"),
      ArgumentOutOfRangeError,
      "there is no block",
    );
  }
  assertThrows(() => itemAt([], 0, "writer"), ArgumentOutOfRangeError, "there is no writer 0");
});

Deno.test("pick: every pick is an item of the list, and an empty list is refused", () => {
  const random = seededRandom(1);
  const list = ["a", "b", "c"];
  for (let round = 0; round < 1_000; round++) {
    assertEquals(list.includes(pick(list, random, "x")), true);
  }
  assertThrows(() => pick([], random, "block"), ArgumentOutOfRangeError, "there is no block");
  assertThrows(() => pick(list, () => 1, "block"), ArgumentOutOfRangeError, "there is no block 3");
});

Deno.test("roundToTenth: one decimal place", () => {
  assertEquals([roundToTenth(1.25), roundToTenth(1.24), roundToTenth(-0.06)], [1.3, 1.2, -0.1]);
  assertEquals(roundToTenth(Number.NaN), Number.NaN);
});
