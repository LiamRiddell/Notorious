/**
 * @module
 * The connection dots (#113): one 16 screen pixels outside each side's middle at every zoom,
 * none on a block under 24 pixels on screen, a 14 pixel hit area, and rectangles, points and
 * zooms that are no number showing and taking nothing.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  DOT_MIN_SIZE,
  DOT_OFFSET,
  DOT_REACH,
  dotAt,
  dotsOf,
  nearDots,
} from "../src/connectionDots.ts";

const NOTE = { x: 0, y: 0, w: 200, h: 100 };

Deno.test("connection dots: one outside each side's middle, the same on screen at every zoom", () => {
  assertEquals(dotsOf(NOTE, 1), [
    { side: "top", point: { x: 100, y: -DOT_OFFSET } },
    { side: "right", point: { x: 200 + DOT_OFFSET, y: 50 } },
    { side: "bottom", point: { x: 100, y: 100 + DOT_OFFSET } },
    { side: "left", point: { x: -DOT_OFFSET, y: 50 } },
  ]);
  assertEquals(dotsOf(NOTE, 0.5)[1]?.point, { x: 200 + 2 * DOT_OFFSET, y: 50 });
  // Under 24 pixels on screen in either direction: none.
  assertEquals(dotsOf(NOTE, 0.23), []);
  assertEquals(dotsOf({ ...NOTE, h: 20 }, 1), []);
  assertEquals(dotsOf({ ...NOTE, w: 24, h: 24 }, 1).length, 4);
});

Deno.test("connection dots: a press within 7 pixels takes a dot", () => {
  const right = 200 + DOT_OFFSET;
  assertEquals(dotAt(NOTE, { x: right + 7, y: 50 }, 1), "right");
  assertEquals(dotAt(NOTE, { x: right + 8, y: 50 }, 1), undefined);
  assertEquals(dotAt(NOTE, { x: 100, y: -DOT_OFFSET }, 1), "top");
  assertEquals(dotAt(NOTE, { x: 100, y: 50 }, 1), undefined, "the block's middle is no dot");
});

Deno.test("hostile: rectangles, points and zooms that are no number show and take nothing", () => {
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(dotsOf({ ...NOTE, x: value }, 1), []);
    assertEquals(dotsOf(NOTE, value), []);
    assertEquals(dotAt(NOTE, { x: value, y: 50 }, 1), undefined);
  }
  assertEquals(dotsOf(NOTE, 0), []);
  assertEquals(dotsOf(NOTE, -1), []);
});

Deno.test("dotAt: a finger reaches a dot 24 pixels away, a mouse 7", () => {
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  const [right] = dotsOf(rect, 1).filter((dot) => dot.side === "right");
  if (right === undefined) throw new Error("expected a right dot");
  const near = { x: right.point.x + 20, y: right.point.y };
  assertEquals(dotAt(rect, near, 1), undefined);
  assertEquals(dotAt(rect, near, 1, 24), "right");
  // A reach that is not a number, or under a mouse's, is a mouse's.
  for (const pixels of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0, 2]) {
    assertEquals(dotAt(rect, near, 1, pixels), undefined, String(pixels));
    assertEquals(dotAt(rect, right.point, 1, pixels), "right", String(pixels));
  }
});

Deno.test("connection dots: a frame's top dot clears the band its name is drawn in", () => {
  // A 24 pixel band: the top dot sits 16 pixels above it, the other three where they were.
  const dots = dotsOf(NOTE, 1, 24);
  assertEquals(dots[0]?.point, { x: 100, y: -(DOT_OFFSET + 24) });
  assertEquals(dots.slice(1), dotsOf(NOTE, 1).slice(1));
  assertEquals(dotsOf(NOTE, 2, 24)[0]?.point, { x: 100, y: -(DOT_OFFSET + 24) / 2 });
  // A press on the name is no dot; a press on the lifted dot is.
  assertEquals(dotAt(NOTE, { x: 100, y: -12 }, 1, 7, 24), undefined);
  assertEquals(dotAt(NOTE, { x: 100, y: -16 }, 1, 7, 24), undefined);
  assertEquals(dotAt(NOTE, { x: 100, y: -40 }, 1, 7, 24), "top");
});

Deno.test("hostile: a band that is no number or below 0 lifts nothing", () => {
  for (const band of [...NUMERIC_EDGES.filter((number) => !Number.isFinite(number)), -24, 0]) {
    assertEquals(dotsOf(NOTE, 1, band), dotsOf(NOTE, 1));
  }
});

Deno.test("connection dots: an outset kind's dots stand past its selection line (ADR-0418)", () => {
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  const line = 16;
  const dots = dotsOf(rect, 1, 0, line);
  assertEquals(dots.map((dot) => dot.point), [
    { x: 50, y: -(DOT_OFFSET + line) },
    { x: 100 + DOT_OFFSET + line, y: 50 },
    { x: 50, y: 100 + DOT_OFFSET + line },
    { x: -(DOT_OFFSET + line), y: 50 },
  ]);
  // A press there takes the dot; the old place, on the line, takes none.
  assertEquals(dotAt(rect, { x: 100 + DOT_OFFSET + line, y: 50 }, 1, 6, 0, line), "right");
  assertEquals(dotAt(rect, { x: 100 + DOT_OFFSET, y: 50 }, 1, 6, 0, line), undefined);
  // At 400% the gap stays screen pixels.
  assertEquals(dotsOf(rect, 4, 0, line)[1]?.point.x, 100 + (DOT_OFFSET + line) / 4);
});

Deno.test("connection dots: a hostile line offset is held to range, never thrown", () => {
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  for (const line of NUMERIC_EDGES) {
    for (const dot of dotsOf(rect, 1, 0, line)) {
      assertEquals(
        Number.isFinite(dot.point.x) && Number.isFinite(dot.point.y),
        true,
        String(line),
      );
      assertEquals(dot.point.x <= 100 + DOT_OFFSET + 64, true, String(line));
    }
  }
});

Deno.test("near dots: on the block and out to where a press takes a dot, at every zoom", () => {
  for (const zoom of [0.25, 1, 4]) {
    const far = (DOT_OFFSET + DOT_REACH) / zoom;
    assertEquals(nearDots(NOTE, { x: 100, y: 50 }, zoom), true, `inside at ${zoom}`);
    for (const { point } of dotsOf(NOTE, zoom)) {
      assertEquals(nearDots(NOTE, point, zoom), true, `a dot at ${zoom}`);
    }
    // Every step across the gap to the right dot is near, and a step past its far edge is not.
    for (let x = 200; x <= 200 + far; x += 1 / zoom) {
      assertEquals(nearDots(NOTE, { x, y: 50 }, zoom), true, `${x} at ${zoom}`);
    }
    assertEquals(nearDots(NOTE, { x: 201 + far, y: 50 }, zoom), false, `past at ${zoom}`);
    assertEquals(nearDots(NOTE, { x: 100, y: 101 + far }, zoom), false, `below at ${zoom}`);
  }
});

Deno.test("near dots: a name band lifts only the top, a selection line widens every side", () => {
  const far = DOT_OFFSET + DOT_REACH;
  assertEquals(nearDots(NOTE, { x: 100, y: -far - 24 }, 1, 24), true);
  assertEquals(nearDots(NOTE, { x: 100, y: -far - 25 }, 1, 24), false);
  assertEquals(nearDots(NOTE, { x: 100, y: 100 + far + 1 }, 1, 24), false);
  assertEquals(nearDots(NOTE, { x: 200 + far + 16, y: 50 }, 1, 0, 16), true);
  assertEquals(nearDots(NOTE, { x: 200 + far + 17, y: 50 }, 1, 0, 16), false);
});

Deno.test("hostile: a block too small for dots, or a zoom or point that is no number, is near nothing", () => {
  const small = { x: 0, y: 0, w: DOT_MIN_SIZE - 1, h: 100 };
  assertEquals(nearDots(small, { x: 5, y: 5 }, 1), false);
  for (const zoom of [0, -1, Number.NaN]) {
    assertEquals(nearDots(NOTE, { x: 100, y: 50 }, zoom), false, String(zoom));
  }
  for (const x of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(nearDots(NOTE, { x, y: 50 }, 1), false, String(x));
  }
  // A band or a line that is no number widens nothing.
  const past = { x: 100, y: -(DOT_OFFSET + DOT_REACH + 1) };
  assertEquals(nearDots(NOTE, past, 1, Number.NaN, Number.NaN), false);
});
