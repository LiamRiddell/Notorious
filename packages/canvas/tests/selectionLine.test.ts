/**
 * @module
 * Tests for where a block's selection line is drawn (ADR-0418, #1807): on the edge or outside it,
 * corners that follow the block's radius plus the offset, and hostile radii, zooms, sizes and
 * turns that draw a sane line or none, never a throw.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import {
  MAX_SELECTION_OFFSET,
  selectionLine,
  selectionOffsetOf,
  traceSelectionLine,
} from "../src/selectionLine.ts";

const CAMERA = { x: 0, y: 0, zoom: 1 };
const CARD = { x: 10, y: 20, w: 200, h: 100 };

Deno.test("selection line: a card's line lies on its edge, its corners its own", () => {
  const line = selectionLine(CAMERA, CARD, { width: 1, offset: 0, radius: 14 });
  assertEquals(line, { x: 10.5, y: 20.5, w: 199, h: 99, radius: 13.5 });
});

Deno.test("selection line: an outset kind's line sits outside, its radius grown by the offset", () => {
  const line = selectionLine(CAMERA, CARD, { width: 1, offset: 16, radius: 14 });
  assertEquals(line, { x: -5.5, y: 4.5, w: 231, h: 131, radius: 29.5 });
  // A square kind keeps square corners outside it.
  assertEquals(selectionLine(CAMERA, CARD, { width: 1, offset: 16, radius: 0 })?.radius, 0);
});

Deno.test("selection line: the offset is screen pixels, the radius board units", () => {
  for (const zoom of [0.25, 1, 4]) {
    const line = selectionLine({ x: 0, y: 0, zoom }, CARD, { width: 1, offset: 16, radius: 14 });
    assert(line !== null);
    assertEquals(line.x, Math.round(CARD.x * zoom) - 16 + 0.5, `the offset at ${zoom}`);
    const expected = Math.min(14 * zoom + 16 - 0.5, Math.min(line.w, line.h) / 2);
    assertEquals(line.radius, expected, `the radius at ${zoom}`);
  }
});

Deno.test("selection line: more contrast's 2 px line stays inside its outer edge", () => {
  const line = selectionLine(CAMERA, CARD, { width: 2, offset: 0, radius: 14 });
  assertEquals([line?.x, line?.w, line?.radius], [11, 198, 13]);
});

Deno.test("selection line: a radius past half the block is a pill, never folded", () => {
  const line = selectionLine(CAMERA, CARD, { width: 1, offset: 0, radius: 10_000 });
  assertEquals(line?.radius, 99 / 2);
});

Deno.test("selection line: hostile radii are square corners", () => {
  for (const radius of [Number.NaN, -14, Number.NEGATIVE_INFINITY]) {
    assertEquals(selectionLine(CAMERA, CARD, { width: 1, offset: 16, radius })?.radius, 0);
  }
  const infinite = selectionLine(CAMERA, CARD, {
    width: 1,
    offset: 0,
    radius: Number.POSITIVE_INFINITY,
  });
  assert(infinite !== null && Number.isFinite(infinite.radius));
});

Deno.test("selection line: zooms of 0.01 and 400 and a block 1 px wide draw a sane line", () => {
  for (const zoom of [0.01, 400]) {
    const line = selectionLine({ x: 0, y: 0, zoom }, CARD, { width: 1, offset: 16, radius: 14 });
    assert(line !== null);
    assert(line.w > 0 && line.h > 0 && line.radius >= 0, `at ${zoom}`);
    assert(line.radius <= Math.min(line.w, line.h) / 2, `the radius held at ${zoom}`);
  }
  const thin = selectionLine(CAMERA, { x: 0, y: 0, w: 1, h: 1 }, {
    width: 1,
    offset: 0,
    radius: 14,
  });
  assertEquals([thin?.w, thin?.h], [1, 1], "a block of 1 px shows two widths across");
});

Deno.test("selection line: an offset is held to range and whole pixels", () => {
  const far = selectionLine(CAMERA, CARD, { width: 1, offset: 1e9, radius: 0 });
  assertEquals(far?.x, CARD.x - MAX_SELECTION_OFFSET + 0.5);
  const near = selectionLine(CAMERA, CARD, { width: 1, offset: -5, radius: 0 });
  assertEquals(near?.x, CARD.x + 0.5);
  assertEquals(selectionLine(CAMERA, CARD, { width: 1, offset: 6.4, radius: 0 })?.x, 4.5);
});

Deno.test("selection line: anything not finite in the camera or the block draws none", () => {
  for (const edge of NUMERIC_EDGES) {
    const camera = selectionLine({ x: edge, y: 0, zoom: 1 }, CARD, {
      width: 1,
      offset: 0,
      radius: 0,
    });
    const block = selectionLine(CAMERA, { ...CARD, w: edge }, {
      width: edge,
      offset: edge,
      radius: edge,
    });
    for (const line of [camera, block]) {
      if (line === null) continue;
      assert([line.x, line.y, line.w, line.h, line.radius].every(Number.isFinite), String(edge));
      assert(line.radius >= 0 && line.radius <= Math.min(line.w, line.h) / 2, String(edge));
    }
  }
});

Deno.test("selection line: 2,000 lines are worked out well inside a frame", () => {
  const started = performance.now();
  for (let index = 0; index < 2_000; index++) {
    selectionLine(CAMERA, { x: index, y: index, w: 120, h: 80 }, {
      width: 1,
      offset: 16,
      radius: 14,
    });
  }
  assertFasterThan(performance.now() - started, 16, "within one frame");
});

Deno.test("selection line: a rounded line traces a rounded rectangle, a square one a rectangle", () => {
  const calls: string[] = [];
  const context = {
    roundRect: () => {
      calls.push("roundRect");
    },
    rect: () => {
      calls.push("rect");
    },
  };
  const rounded = selectionLine(CAMERA, CARD, { width: 1, offset: 0, radius: 14 });
  const square = selectionLine(CAMERA, CARD, { width: 1, offset: 0, radius: 0 });
  assert(rounded !== null && square !== null);
  // The trace uses only these two calls of the overlay's 2D context.
  traceSelectionLine(context, rounded);
  traceSelectionLine(context, square);
  assertEquals(calls, ["roundRect", "rect"]);
});

Deno.test("selection line: a kind's offset is the look's outset or inset", () => {
  const look = { offsetInset: 0, offsetOutset: 16 };
  assertEquals(selectionOffsetOf("outset", look), 16);
  assertEquals(selectionOffsetOf("inset", look), 0);
});
