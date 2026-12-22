/**
 * @module
 * Tests for the scene's part in an edit that stay pure: how far the camera pans to keep the
 * caret inside the canvas, and the limits an edit's camera works within.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  CARET_MARGIN,
  MAX_READING_ZOOM,
  MAX_ZOOM,
  READABLE_PIXELS,
  READING_MS,
  READING_PIXELS,
  readingZoom,
  revealShift,
  visibleHeight,
} from "../module.ts";

Deno.test("scene editing: the caret is kept 40 pixels inside the canvas, and no more is panned", () => {
  assertEquals(revealShift(100, 2, 800), 0, "inside: nothing");
  assertEquals(revealShift(10, 2, 800), 10 - CARET_MARGIN, "near the start: pan back");
  assertEquals(revealShift(-300, 2, 800), -300 - CARET_MARGIN, "off the start");
  assertEquals(revealShift(790, 20, 800), 790 + 20 - (800 - CARET_MARGIN), "past the end");
  assertEquals(revealShift(5, 2, CARET_MARGIN * 2 - 1), 0, "a canvas too small keeps no margin");
});

Deno.test("scene editing: hostile numbers pan nothing", () => {
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(revealShift(value, 2, 800), 0);
    assertEquals(revealShift(10, value, 800), 0);
    assertEquals(revealShift(10, 2, value), 0);
  }
});

Deno.test("scene editing: an edit brings text from under 9 pixels to 16, at most 400%", () => {
  assertEquals([READABLE_PIXELS, READING_PIXELS, MAX_READING_ZOOM, READING_MS], [9, 16, 4, 150]);
  assertEquals(MAX_READING_ZOOM <= MAX_ZOOM, true);
});

Deno.test("scene editing: entering at 5%, 34%, 35%, 100% and 400% zooms only text too small", () => {
  // A sticky's 16-unit text, a note's 14 and a frame's 13-unit name, at each zoom an edit opens.
  const sticky = [0.05, 0.34, 0.35, 1, 4].map((zoom) => readingZoom(16, zoom));
  assertEquals(sticky, [1, 1, 1, null, null]);
  const note = [0.05, 0.34, 0.35, 1, 4].map((zoom) => readingZoom(14, zoom));
  assertEquals(note, [16 / 14, 16 / 14, 16 / 14, null, null]);
  // 9 pixels is readable: 16-unit text at 56.25% is exactly 9 on screen.
  assertEquals(readingZoom(16, 9 / 16), null);
  assert((readingZoom(16, 9 / 16 - 0.001) ?? 0) > 9 / 16);
  // Tiny text is brought in no further than 400%.
  assertEquals(readingZoom(1, 0.05), MAX_READING_ZOOM);
});

Deno.test("scene editing: a size or a zoom that is no number above 0 zooms nothing", () => {
  for (const value of [...NUMERIC_EDGES.filter((number) => !(number > 0)), Infinity]) {
    assertEquals(readingZoom(value, 0.05), null, `text ${value}`);
    assertEquals(readingZoom(16, value), null, `zoom ${value}`);
  }
});

Deno.test("visible height: the on-screen keyboard's top cuts the canvas the caret is kept in (#233)", () => {
  // A canvas from 40 to 840 on the page; the keyboard leaves the top 500 pixels of the page.
  assertEquals(visibleHeight(40, 800, { offsetTop: 0, height: 500 }), 460);
  // No keyboard: the whole canvas.
  assertEquals(visibleHeight(40, 800, { offsetTop: 0, height: 1000 }), 800);
  assertEquals(visibleHeight(40, 800, null), 800);
  // The page scrolled under the keyboard: the visual viewport's own top counts.
  assertEquals(visibleHeight(40, 800, { offsetTop: 200, height: 500 }), 660);
  // A keyboard over the whole canvas leaves none, never less.
  assertEquals(visibleHeight(40, 800, { offsetTop: 0, height: 10 }), 0);
  for (const broken of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(visibleHeight(40, 800, { offsetTop: broken, height: 500 }), 800, String(broken));
    assertEquals(visibleHeight(40, 800, { offsetTop: 0, height: broken }), 800, String(broken));
  }
  // With the keyboard's 460 pixels, a caret at 600 is panned up into them.
  assert(revealShift(600, 20, visibleHeight(40, 800, { offsetTop: 0, height: 500 })) > 0);
});
