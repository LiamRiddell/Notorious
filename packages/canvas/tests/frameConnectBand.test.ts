/**
 * @module
 * The band in which a frame takes a connector end (#47, ADR-0223): the frame's grip with its
 * border widened to CONNECT_EDGE_PIXELS, read through `gripHolds` as the scene reads it.
 */
import { assert, assertEquals } from "@std/assert";
import { FRAME_NAME_BAND } from "./frameStandIn.ts";
import { gripHolds } from "../src/blocks/rules.ts";
import { CONNECT_EDGE_PIXELS } from "../src/connectionDots.ts";
import { NUMERIC_EDGES } from "#test-kit";

const FRAME = { x: 0, y: 0, w: 400, h: 300 };
const WIDE = { ...FRAME_NAME_BAND, edge: Math.max(FRAME_NAME_BAND.edge, CONNECT_EDGE_PIXELS) };

Deno.test("frame connect band: 12 pixels either side of the border, not the middle", () => {
  assertEquals(CONNECT_EDGE_PIXELS, 12);
  // Inside the right border: 12 pixels is held, 13 is the empty middle.
  assert(gripHolds(WIDE, FRAME, { x: 388, y: 150 }, 1));
  assert(!gripHolds(WIDE, FRAME, { x: 387, y: 150 }, 1));
  // Outside it too, and the press band stays 6.
  assert(gripHolds(WIDE, FRAME, { x: 412, y: 150 }, 1));
  assert(!gripHolds(WIDE, FRAME, { x: 413, y: 150 }, 1));
  assert(gripHolds(FRAME_NAME_BAND, FRAME, { x: 394, y: 150 }, 1));
  assert(!gripHolds(FRAME_NAME_BAND, FRAME, { x: 393, y: 150 }, 1));
  assert(!gripHolds(WIDE, FRAME, { x: 200, y: 150 }, 1), "the middle is board");
});

Deno.test("frame connect band: the name band above the frame still holds", () => {
  assert(gripHolds(WIDE, FRAME, { x: 200, y: -20 }, 1));
});

Deno.test("frame connect band: the reach is in screen pixels at every zoom", () => {
  assert(gripHolds(WIDE, FRAME, { x: 376, y: 150 }, 0.5), "24 units is 12 pixels at half zoom");
  assert(!gripHolds(WIDE, FRAME, { x: 374, y: 150 }, 0.5));
  assert(gripHolds(WIDE, FRAME, { x: 399, y: 150 }, 4));
  assert(!gripHolds(WIDE, FRAME, { x: 396, y: 150 }, 4));
});

Deno.test("hostile: points, rectangles and zooms that are no number hold nothing", () => {
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assert(!gripHolds(WIDE, FRAME, { x: value, y: 150 }, 1), String(value));
    assert(!gripHolds(WIDE, { ...FRAME, w: value }, { x: 399, y: 150 }, 1), String(value));
    assert(!gripHolds(WIDE, FRAME, { x: 399, y: 150 }, value), String(value));
  }
  assert(!gripHolds(WIDE, FRAME, { x: 399, y: 150 }, 0));
  assert(!gripHolds(WIDE, FRAME, { x: 399, y: 150 }, -1));
});
