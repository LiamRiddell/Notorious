/**
 * @module
 * What the end strip plays read of the refit rule: the stretch of the board that was in view and
 * where it lands on screen. Hostile: cameras that are not usable, boxes that are not finite, a
 * board with nothing in view.
 */
import { assertEquals } from "@std/assert";
import { seenSpan, spanOnScreen } from "../harness/endStripRefitRule.ts";

const ROOM = { width: 1000, height: 600 };

Deno.test("the span that was in view starts at the first block and ends at the last", () => {
  const blocks = [{ x: 100, y: 50, w: 200, h: 100 }, { x: 500, y: 80, w: 300, h: 100 }];
  assertEquals(seenSpan(blocks, { x: 0, y: 0, zoom: 1 }, ROOM), { start: 100, end: 800 });
});

Deno.test("a block cut by the view's edge counts only for the part in view", () => {
  const blocks = [{ x: 900, y: 0, w: 400, h: 100 }, { x: -300, y: 0, w: 500, h: 100 }];
  assertEquals(seenSpan(blocks, { x: 0, y: 0, zoom: 1 }, ROOM), { start: 0, end: 1000 });
});

Deno.test("a block above, below or beside the view is not in view", () => {
  const blocks = [
    { x: 100, y: 700, w: 100, h: 50 },
    { x: 1100, y: 0, w: 100, h: 50 },
    { x: 100, y: -200, w: 100, h: 50 },
  ];
  assertEquals(seenSpan(blocks, { x: 0, y: 0, zoom: 1 }, ROOM), null);
});

Deno.test("the zoom scales what the view shows", () => {
  const blocks = [{ x: 0, y: 0, w: 4000, h: 100 }];
  assertEquals(seenSpan(blocks, { x: 0, y: 0, zoom: 0.5 }, ROOM), { start: 0, end: 2000 });
});

Deno.test("a camera or a box that is not usable reads as nothing in view", () => {
  const block = { x: 0, y: 0, w: 100, h: 100 };
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(seenSpan([block], { x: 0, y: 0, zoom }, ROOM), null);
  }
  assertEquals(seenSpan([block], { x: Number.NaN, y: 0, zoom: 1 }, ROOM), null);
  assertEquals(
    seenSpan([{ x: Number.NaN, y: 0, w: 100, h: 100 }], { x: 0, y: 0, zoom: 1 }, ROOM),
    null,
  );
  assertEquals(seenSpan([], { x: 0, y: 0, zoom: 1 }, ROOM), null);
});

Deno.test("a span lies on screen from the canvas's start under the camera", () => {
  assertEquals(spanOnScreen({ start: 100, end: 300 }, { x: 50, y: 0, zoom: 2 }), {
    left: 100,
    right: 500,
  });
});
