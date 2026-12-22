/**
 * @module
 * The results' glide (§4.8, #1712): the rows that fade in are only those that were not there, a
 * row's place is read inside its scroller whatever it is scrolled to, and a row that moved less than
 * half a pixel or cannot be measured does not glide.
 */
import { assertEquals } from "@std/assert";
import { newRows, rowTops } from "../src/resultGlide.ts";
import { glideDeltas } from "../src/toastMotion.ts";

Deno.test("result glide: only rows that were not there before fade in", () => {
  const before = new Map([["a", 0], ["b", 40]]);
  const after = new Map([["b", 0], ["c", 40], ["d", 80]]);
  assertEquals(newRows(before, after), ["c", "d"]);
  assertEquals(newRows(new Map(), after), ["b", "c", "d"]);
  assertEquals(newRows(after, new Map()), []);
});

Deno.test("result glide: a row that stays glides by how far it moved, and one that did not stays", () => {
  const before = new Map([["a", 0], ["b", 40], ["c", 80]]);
  const after = new Map([["b", 0], ["c", 80.2], ["a", Number.NaN]]);
  assertEquals([...glideDeltas(before, after)], [["b", 40]]);
});

Deno.test("result glide: a row's top is read inside its scroller, scrolled or not", () => {
  const row = (top: number) => ({ getBoundingClientRect: () => ({ top }) });
  const first = row(120);
  const second = row(160);
  const scroller = (top: number, scrollTop: number) => ({
    scrollTop,
    getBoundingClientRect: () => ({ top }),
    querySelectorAll: () => [first, second],
  });
  assertEquals([...rowTops(scroller(100, 0), "[data-command]").values()], [20, 60]);
  // Scrolled by 40, the rows sit 40 higher on screen and read the same places.
  const scrolledFirst = row(80);
  const scrolledSecond = row(120);
  const scrolled = {
    scrollTop: 40,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: () => [scrolledFirst, scrolledSecond],
  };
  assertEquals([...rowTops(scrolled, "[data-command]").values()], [20, 60]);
  assertEquals(rowTops({ ...scrolled, querySelectorAll: () => [] }, "x").size, 0);
});
