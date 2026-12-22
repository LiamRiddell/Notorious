/**
 * The room a rail can still grow into under the board island's clearance (`freeRoom`, railFold.ts):
 * the windows the Select tool was covered at, a roomy window, and readings that are not numbers.
 */
import { assertEquals } from "@std/assert";
import { freeRoom } from "../src/railFold.ts";

Deno.test("free room: the column less the rail less the clearance over it", () => {
  assertEquals(freeRoom(476, 456, 56), -36);
  assertEquals(freeRoom(550, 456, 56), 38);
  assertEquals(freeRoom(656, 456, 56), 144);
});

Deno.test("free room: no clearance, a negative one or one that is not a number keeps the old reading", () => {
  assertEquals(freeRoom(550, 456, 0), 94);
  assertEquals(freeRoom(550, 456, -20), 94);
  assertEquals(freeRoom(550, 456, Number.NaN), 94);
  assertEquals(freeRoom(550, 456, Number.POSITIVE_INFINITY), 94);
});

Deno.test("free room: a reading that is not a number is not a number, so nothing folds", () => {
  assertEquals(Number.isNaN(freeRoom(Number.NaN, 456, 56)), true);
  assertEquals(Number.isNaN(freeRoom(550, Number.NaN, 56)), true);
});
