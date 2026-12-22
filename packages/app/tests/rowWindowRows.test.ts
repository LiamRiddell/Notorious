/**
 * @module
 * The virtual list's window of rows at the Comments panel's row height (#209, #1113): only the
 * rows in view and a few beyond are drawn, Up, Down, Home and End step through them and stop at
 * the ends, a row out of view scrolls just into view, and the window and the scroll agree at the
 * ends of a list of 20,000. Hostile: numbers that are not lengths and keys that step nowhere.
 */
import { assert, assertEquals } from "@std/assert";
import { ROW_OVERSCAN, RowPlaces, rowSpan, steppedIndex, topShowing } from "../src/rowWindow.ts";

/**
 * The Comments panel's row height (`PANEL_ROW_HEIGHT` in `@notorious/plugin-comments`).
 */
const PANEL_ROW_HEIGHT = 132;

/**
 * The places of `count` panel rows, each PANEL_ROW_HEIGHT tall.
 */
function panelPlaces(count: number): RowPlaces {
  return new RowPlaces(Array.from({ length: count }, () => PANEL_ROW_HEIGHT));
}

Deno.test("panel window: only the rows in view and a few beyond are drawn", () => {
  // An empty list, the top, the middle, past the end, then numbers that are not lengths.
  assertEquals(rowSpan(panelPlaces(0), 0, 500), { first: 0, end: 0 });
  const top = rowSpan(panelPlaces(1000), 0, PANEL_ROW_HEIGHT * 5 - 1);
  assertEquals(top, { first: 0, end: 5 + ROW_OVERSCAN });
  const middle = rowSpan(panelPlaces(1000), PANEL_ROW_HEIGHT * 100, PANEL_ROW_HEIGHT * 5 - 1);
  assertEquals(middle, { first: 100 - ROW_OVERSCAN, end: 105 + ROW_OVERSCAN });
  const past = rowSpan(panelPlaces(10), 1e9, 500);
  assert(past.end === 10 && past.first >= 10 - 1 - ROW_OVERSCAN, "scrolled past the end");
  assertEquals(rowSpan(panelPlaces(10), 0, 1e9).end, 10, "never past the list");
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -50]) {
    const read = rowSpan(panelPlaces(100), bad, bad);
    assert(read.first >= 0 && read.end >= read.first && read.end <= 100, String(bad));
  }
});

Deno.test("panel keys: Up and Down stop at the ends, Home and End jump, others do nothing", () => {
  assertEquals(steppedIndex(0, "ArrowDown", 3), 1);
  assertEquals(steppedIndex(2, "ArrowDown", 3), 2);
  assertEquals(steppedIndex(0, "ArrowUp", 3), 0);
  assertEquals(steppedIndex(2, "ArrowUp", 3), 1);
  assertEquals(steppedIndex(1, "Home", 3), 0);
  assertEquals(steppedIndex(1, "End", 3), 2);
  assertEquals(steppedIndex(1, "Enter", 3), null);
  assertEquals(steppedIndex(0, "ArrowDown", 0), null);
  // Starting from no row (-1), a row past the list or one that is not a number.
  assertEquals(steppedIndex(-1, "ArrowDown", 3), 1);
  assertEquals(steppedIndex(99, "ArrowUp", 3), 1);
  assertEquals(steppedIndex(NaN, "ArrowDown", 3), 1);
  assertEquals(steppedIndex(0, "ArrowDown", Infinity), null);
});

Deno.test("panel keys: a row out of view scrolls just into view, one in view stays", () => {
  const row = PANEL_ROW_HEIGHT;
  const places = panelPlaces(20);
  assertEquals(topShowing(places, 0, 0, 400), 0);
  assertEquals(topShowing(places, 1, 0, 400), 0);
  assertEquals(topShowing(places, 10, 0, 400), 11 * row - 400);
  assertEquals(topShowing(places, 2, 10 * row, 400), 2 * row);
  assertEquals(topShowing(places, -3, 50, 400), 0);
  // A list shorter than a row still shows the row's top.
  assertEquals(topShowing(places, 5, 0, 10), 6 * row - 10);
});

Deno.test("panel rows: the window and the scroll agree at the ends of a very long list", () => {
  const last = 19_999;
  const places = panelPlaces(20_000);
  assertEquals(topShowing(places, last, 0, 600), (last + 1) * PANEL_ROW_HEIGHT - 600);
  assertEquals(rowSpan(places, last * PANEL_ROW_HEIGHT, PANEL_ROW_HEIGHT).end, 20_000);
  // A window of 20,000 rows draws only a screenful.
  const slice = rowSpan(places, 0, 600);
  assert(slice.end - slice.first <= 20);
  // A window height that is not a number draws no row that is not there.
  for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    const window = rowSpan(panelPlaces(50), 0, bad);
    assert(window.first >= 0 && window.end <= 50 && window.first <= window.end);
  }
});
