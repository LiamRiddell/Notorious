/**
 * Which rows of a long list the board's panels draw (#1446): each row placed by its measured or
 * estimated height, the rows in view and a few past each edge, the row with the keyboard kept,
 * the keys that move between rows, the scroll that shows a row, the end a log follows, and the
 * anchor that keeps the reader's place when rows arrive above. Hostile: heights and scrolls
 * that are not numbers, negative or huge, lists longer than the cap, keys named like prototype
 * properties.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  anchoredTop,
  anchorsOf,
  atEnd,
  drawnRows,
  END_SLACK,
  FIRST_VIEW_HEIGHT,
  firstSpan,
  MAX_ROW_HEIGHT,
  MAX_ROWS,
  placedHeight,
  placeHeld,
  ROW_OVERSCAN,
  rowHeights,
  RowPlaces,
  rowSpan,
  sameSpan,
  steppedIndex,
  topShowing,
} from "../src/rowWindow.ts";

/**
 * `count` rows of `height` pixels each.
 */
function even(count: number, height = 40): RowPlaces {
  return new RowPlaces(Array.from({ length: count }, () => height));
}

Deno.test("row places: each row's top is the sum of the heights above it", () => {
  const places = new RowPlaces([32, 40, 64]);
  assertEquals(places.count, 3);
  assertEquals(places.height, 136);
  assertEquals([0, 1, 2, 3].map((index) => places.top(index)), [0, 32, 72, 136]);
  assertEquals(places.heightOf(1), 40);
  assertEquals(places.indexAt(0), 0);
  assertEquals(places.indexAt(31.9), 0);
  assertEquals(places.indexAt(32), 1);
  assertEquals(places.indexAt(135), 2);
  // Past either end: the first or the last row; an empty list answers row 0 and height 0.
  assertEquals(places.indexAt(-500), 0);
  assertEquals(places.indexAt(1e12), 2);
  assertEquals(new RowPlaces([]).height, 0);
  assertEquals(new RowPlaces([]).indexAt(10), 0);
});

Deno.test("row places: heights that are not heights are read as one pixel, huge ones are capped", () => {
  for (const bad of [...NUMERIC_EDGES, -40, 0]) {
    const places = new RowPlaces([bad, 10]);
    assert(Number.isFinite(places.height), String(bad));
    assert(places.top(1) >= 1 && places.top(1) <= MAX_ROW_HEIGHT, String(bad));
  }
  assertEquals(placedHeight(Number.NaN, 40), 40);
  assertEquals(placedHeight("40", 32), 32);
  assertEquals(placedHeight(1e9, 32), MAX_ROW_HEIGHT);
  assertEquals(placedHeight(undefined, Number.NaN), 1);
  // Indexes that are not whole or not numbers read as the nearest row there is.
  const places = even(5);
  assertEquals(places.top(Number.NaN), 0);
  assertEquals(places.top(2.7), 80);
  assertEquals(places.heightOf(-1), 0);
  assertEquals(places.heightOf(Number.POSITIVE_INFINITY), 0);
});

Deno.test("row heights: measured by key wins over the estimate, at most MAX_ROWS rows", () => {
  const rows = ["a", "b", "constructor", "__proto__"];
  const measured = new Map([["b", 90], ["__proto__", 70], ["c", 5]]);
  assertEquals(rowHeights(rows, (row) => row, () => 40, measured), [40, 90, 40, 70]);
  // A measured height that is not one keeps the estimate.
  assertEquals(rowHeights(["a"], (row) => row, () => 40, new Map([["a", Number.NaN]])), [40]);
  const long = Array.from({ length: MAX_ROWS + 10 }, (_, at) => at);
  assertEquals(rowHeights(long, String, () => 1, new Map()).length, MAX_ROWS);
});

Deno.test("row span: the rows in view and ROW_OVERSCAN past each edge", () => {
  const places = even(10_000);
  assertEquals(rowSpan(places, 0, 400), { first: 0, end: 11 + ROW_OVERSCAN });
  assertEquals(rowSpan(places, 4_000, 400), {
    first: 100 - ROW_OVERSCAN,
    end: 111 + ROW_OVERSCAN,
  });
  assertEquals(rowSpan(places, places.height, 400).end, 10_000, "never past the end");
  assertEquals(rowSpan(new RowPlaces([]), 0, 400), { first: 0, end: 0 });
  // A view above the list (its header still in view) draws its first rows.
  assertEquals(rowSpan(places, -300, 400).first, 0);
  // Ten thousand rows of any height still draw a screenful.
  const span = rowSpan(places, 200_000, 800);
  assert(span.end - span.first <= 800 / 40 + 2 * ROW_OVERSCAN + 2);
});

Deno.test("row span: hostile scrolls and heights draw a screenful, never every row", () => {
  const places = even(10_000);
  for (const bad of [...NUMERIC_EDGES, -1e12]) {
    const span = rowSpan(places, bad, bad);
    assert(span.first >= 0 && span.first <= span.end && span.end <= 10_000, String(bad));
    assert(span.end - span.first <= FIRST_VIEW_HEIGHT / 40 + 2 * ROW_OVERSCAN + 2, String(bad));
  }
  // An overscan that is not a count is read as none, or at most a hundred.
  assertEquals(rowSpan(places, 0, 400, Number.NaN), { first: 0, end: 11 });
  assertEquals(rowSpan(places, 0, 400, 1e9).end, 111);
});

Deno.test("first span: the top screenful, or the last for a list that follows its end", () => {
  const places = even(1_000);
  assertEquals(firstSpan(places, false).first, 0);
  const end = firstSpan(places, true);
  assertEquals(end.end, 1_000);
  assert(end.first > 900);
  assertEquals(firstSpan(even(3), true), { first: 0, end: 3 });
  assert(sameSpan({ first: 1, end: 2 }, { first: 1, end: 2 }));
  assert(!sameSpan({ first: 1, end: 2 }, { first: 1, end: 3 }));
});

Deno.test("drawn rows: the span, and the row with the keyboard wherever it is, in order", () => {
  assertEquals(drawnRows({ first: 10, end: 13 }, null, 100), [10, 11, 12]);
  assertEquals(drawnRows({ first: 10, end: 13 }, 2, 100), [2, 10, 11, 12]);
  assertEquals(drawnRows({ first: 10, end: 13 }, 99, 100), [10, 11, 12, 99]);
  assertEquals(drawnRows({ first: 10, end: 13 }, 11, 100), [10, 11, 12], "never twice");
  // A kept row that is not in the list, and spans past it, are left out.
  for (const bad of [-1, 100, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(drawnRows({ first: 10, end: 13 }, bad, 100), [10, 11, 12], String(bad));
  }
  assertEquals(drawnRows({ first: 98, end: 140 }, null, 100), [98, 99]);
  assertEquals(drawnRows({ first: 5, end: 2 }, null, 100), []);
  assertEquals(drawnRows({ first: 0, end: 5 }, 0, Number.NaN), []);
  assertEquals(drawnRows({ first: 0, end: 5 }, null, -3), []);
});

Deno.test("row keys: Up and Down stop at the ends, Home and End jump, others do nothing", () => {
  assertEquals(steppedIndex(0, "ArrowDown", 3), 1);
  assertEquals(steppedIndex(2, "ArrowDown", 3), 2);
  assertEquals(steppedIndex(0, "ArrowUp", 3), 0);
  assertEquals(steppedIndex(1, "Home", 3), 0);
  assertEquals(steppedIndex(1, "End", 10_000), 9_999);
  for (const key of ["Enter", "Tab", "", ...PROTOTYPE_WORDS]) {
    assertEquals(steppedIndex(1, key, 3), null, key);
  }
  assertEquals(steppedIndex(0, "ArrowDown", 0), null);
  assertEquals(steppedIndex(Number.NaN, "ArrowDown", 3), 1);
  assertEquals(steppedIndex(0, "End", Number.POSITIVE_INFINITY), null);
  assertEquals(steppedIndex(0, "End", MAX_ROWS * 10), MAX_ROWS - 1);
});

Deno.test("showing a row: no further than it must, a row in view leaves the list", () => {
  const places = new RowPlaces([40, 40, 200, 40]);
  assertEquals(topShowing(places, 0, 0, 100), 0);
  assertEquals(topShowing(places, 2, 0, 100), 180, "a tall row's end comes into view");
  assertEquals(topShowing(places, 1, 60, 100), 40, "a row above comes to the top");
  assertEquals(topShowing(places, 0, 10, 100), 0);
  assertEquals(topShowing(places, 1, 0, 100), 0, "already in view");
  assertEquals(topShowing(places, 1, Number.NaN, Number.NaN), 0);
});

Deno.test("the end: within END_SLACK counts, a list with nothing to scroll is at it", () => {
  assert(atEnd(600, 400, 1_000));
  assert(atEnd(600 - END_SLACK, 400, 1_000));
  assert(!atEnd(600 - END_SLACK - 1, 400, 1_000));
  assert(atEnd(0, 400, 100));
  assert(atEnd(Number.NaN, 400, 1_000), "a scroller that cannot be read follows");
});

Deno.test("the anchors: rows added above keep the reader's rows where they were", () => {
  const keys = Array.from({ length: 100 }, (_, at) => `row-${at}`);
  const before = even(100);
  const keyAt = (index: number) => keys[index];
  const anchors = anchorsOf(before, 1_010, 400, keyAt);
  assertEquals(anchors, [
    { key: "row-30", above: -190 },
    { key: "row-25", above: 10 },
    { key: "row-35", above: -390 },
  ]);
  // Fifty earlier rows arrive above: the same row, the same ten pixels into it.
  const grown = [...Array.from({ length: 50 }, (_, at) => `older-${at}`), ...keys];
  const after = even(150);
  const index = (key: string) => {
    const at = grown.indexOf(key);
    return at < 0 ? undefined : at;
  };
  assertEquals(anchoredTop(after, anchors, index), 75 * 40 + 10);
  // The middle row took a new key: the top one keeps the place.
  const renamed = (key: string) => key === "row-30" ? undefined : index(key);
  assertEquals(anchoredTop(after, anchors, renamed), 75 * 40 + 10);
  // A view still above the list keeps its distance above it.
  const header = anchorsOf(before, -120, 100, keyAt);
  assertEquals(header, [{ key: "row-0", above: -120 }]);
  assertEquals(anchoredTop(after, header, index), 50 * 40 - 120);
});

Deno.test("the anchors: gone rows, empty lists and views that are not numbers keep nothing", () => {
  const keys = ["a", "b", "c"];
  const places = even(3);
  assertEquals(anchoredTop(places, [{ key: "gone", above: 0 }], () => undefined), null);
  assertEquals(anchoredTop(places, [{ key: "a", above: Number.NaN }], () => 0), null);
  assertEquals(anchoredTop(places, [], () => 0), null);
  assertEquals(anchorsOf(new RowPlaces([]), 0, 100, () => "a"), []);
  assertEquals(anchorsOf(places, Number.NaN, 100, (at) => keys[at]), []);
  assertEquals(anchorsOf(places, 0, 100, () => undefined), []);
  // A height that is not one reads as a single pixel: the top row alone.
  assertEquals(anchorsOf(places, 0, Number.NaN, (at) => keys[at]), [{ key: "a", above: 0 }]);
  // Keys named like prototype properties are only keys.
  const words = ["__proto__", "constructor", "toString"];
  const hostile = anchorsOf(places, 0, 120, (at) => words[at]);
  assertEquals(hostile.map((anchor) => anchor.key), ["constructor", "__proto__", "toString"]);
});

Deno.test("the held place: a still scroller keeps its rows, a moved one or a gone row does not", () => {
  const keys = Array.from({ length: 100 }, (_, at) => `row-${at}`);
  const places = even(100);
  const index = (key: string) => {
    const at = keys.indexOf(key);
    return at < 0 ? undefined : at;
  };
  const anchors = anchorsOf(places, 1_010, 400, (at) => keys[at]);
  assert(placeHeld(places, anchors, 1_010, 1_010, index));
  assert(placeHeld(places, anchors, 1_010.4, 1_010, index), "under half a pixel is still");
  assert(!placeHeld(places, anchors, 1_011, 1_010, index), "a scroll of the reader's");
  assert(!placeHeld(places, anchors, Number.NaN, 1_010, index), "a number that is no place");
  assert(!placeHeld(places, anchors, 1_010, 1_010, () => undefined), "every noted row gone");
  assert(!placeHeld(places, [], 0, 0, index), "nothing noted yet");
});

Deno.test("row places: a long chat reply of 60,000 pixels is placed at its measured height", () => {
  assertEquals(placedHeight(60_000, 32), 60_000);
  assertEquals(new RowPlaces([60_000, 40]).top(1), 60_000);
});
