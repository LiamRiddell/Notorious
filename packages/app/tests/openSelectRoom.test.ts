/**
 * @module
 * The room an open list keeps inside a dialog's scrolling body, so the Export dialog's Format list
 * is no longer cut at the body's foot.
 */
import { assertEquals } from "@std/assert";
import { roomForList } from "../src/openSelect.tsx";

Deno.test("roomForList: the box is as tall as its list reaches", () => {
  assertEquals(roomForList(100, 36, 100 + 36 + 230), 266);
  assertEquals(roomForList(100.4, 36, 366.2), 266);
});

Deno.test("roomForList: a list shorter than the box leaves the box as it is", () => {
  assertEquals(roomForList(100, 36, 120), 36);
});

Deno.test("roomForList: a measure that is not a number leaves the box as it is", () => {
  assertEquals(roomForList(Number.NaN, 36, 300), 36);
  assertEquals(roomForList(0, -5, Number.NaN), 0);
});
