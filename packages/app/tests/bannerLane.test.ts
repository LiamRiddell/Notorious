/**
 * @module
 * Tests for where a banner over the canvas sits (../src/bannerLane.ts, #1185) and the side a part
 * placed by its start or end sits on (`physicalEdge` in ../src/canvasInsets.ts): beside the open
 * History panel, beside the Frames panel and the rail, mirrored right to left, under the find
 * bar, a canvas not yet measured, panels that leave no room, rectangles that are not numbers,
 * and a part declared under a hostile id.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  BANNER_GUTTER,
  BANNER_MAX_WIDTH,
  BANNER_MIN_LANE,
  bannerLane,
  laneMiddle,
} from "../src/bannerLane.ts";
import { type CanvasInset, CanvasInsets, joinedRect, physicalEdge } from "../src/canvasInsets.ts";

/**
 * The canvas the tests place on, in pixels: the Storybook window the issue was seen in.
 */
const VIEWPORT = { width: 1_280, height: 720 };

/**
 * The open History panel at the end of the board, 8 pixels from the edge.
 */
const HISTORY: CanvasInset = { rect: { x: 912, y: 8, w: 360, h: 704 }, edge: "right" };

/**
 * The tool rail along the start of the board.
 */
const RAIL: CanvasInset = { rect: { x: 12, y: 200, w: 46, h: 320 }, edge: "left" };

/**
 * The whole canvas less the gutters.
 */
const WHOLE = { left: BANNER_GUTTER, right: BANNER_GUTTER, top: BANNER_GUTTER };

Deno.test("banner lane: nothing open gives the whole canvas less the gutters", () => {
  assertEquals(bannerLane(VIEWPORT, []), WHOLE);
});

Deno.test("banner lane: the open History panel moves the lane's end beside it", () => {
  const lane = bannerLane(VIEWPORT, [HISTORY]);
  assertEquals(lane, { left: BANNER_GUTTER, right: 1_280 - 912 + BANNER_GUTTER, top: 12 });
  // The lane ends a gutter before the panel starts, so a banner centered in it never covers it.
  assertEquals(VIEWPORT.width - lane.right, HISTORY.rect.x - BANNER_GUTTER);
});

Deno.test("banner lane: the rail and a panel narrow both sides", () => {
  const frames: CanvasInset = { rect: { x: 992, y: 64, w: 280, h: 592 }, edge: "right" };
  const lane = bannerLane(VIEWPORT, [RAIL, frames]);
  assertEquals(lane.left, 12 + 46 + BANNER_GUTTER);
  assertEquals(lane.right, 1_280 - 992 + BANNER_GUTTER);
});

Deno.test("banner lane: a right to left page has the panel on the left", () => {
  const mirrored: CanvasInset = {
    rect: { x: 8, y: 8, w: 360, h: 704 },
    edge: physicalEdge("right", "rtl"),
  };
  const lane = bannerLane(VIEWPORT, [mirrored]);
  assertEquals(lane, { left: 368 + BANNER_GUTTER, right: BANNER_GUTTER, top: BANNER_GUTTER });
});

Deno.test("banner lane: the find bar along the top moves the banner under it", () => {
  const find: CanvasInset = { rect: { x: 400, y: 12, w: 480, h: 44 }, edge: "top" };
  assertEquals(bannerLane(VIEWPORT, [find]).top, 56 + BANNER_GUTTER);
});

Deno.test("banner lane: parts that float in a corner do not narrow it", () => {
  const zoom: CanvasInset = { rect: { x: 1_100, y: 0, w: 180, h: 40 }, edge: "none" };
  assertEquals(bannerLane(VIEWPORT, [zoom]), WHOLE);
});

Deno.test("banner lane: a canvas not yet measured gives the whole canvas", () => {
  assertEquals(bannerLane({ width: 0, height: 0 }, [HISTORY]), WHOLE);
  assertEquals(bannerLane({ width: Number.NaN, height: 720 }, [HISTORY]), WHOLE);
  assertEquals(bannerLane({ width: -50, height: 720 }, [HISTORY]), WHOLE);
});

Deno.test("banner lane: panels that leave less than the narrowest lane give the whole canvas", () => {
  const narrow = { width: 500, height: 720 };
  const panel: CanvasInset = { rect: { x: 200, y: 8, w: 292, h: 704 }, edge: "right" };
  assert(200 - 2 * BANNER_GUTTER < BANNER_MIN_LANE);
  assertEquals(bannerLane(narrow, [panel]), WHOLE);
  // Exactly the narrowest lane is still kept.
  const room = BANNER_MIN_LANE + 2 * BANNER_GUTTER;
  const fits: CanvasInset = { rect: { x: room, y: 8, w: 100, h: 704 }, edge: "right" };
  assertEquals(bannerLane({ width: room + 100, height: 720 }, [fits]).right, 100 + BANNER_GUTTER);
});

Deno.test("banner lane: a part along the top past the bottom gives the whole canvas", () => {
  const tall: CanvasInset = { rect: { x: 0, y: 0, w: 1_280, h: 900 }, edge: "top" };
  assertEquals(bannerLane(VIEWPORT, [tall]), WHOLE);
});

Deno.test("banner lane: the widest banner fits beside the History panel at 1280", () => {
  const lane = bannerLane(VIEWPORT, [HISTORY]);
  assert(VIEWPORT.width - lane.left - lane.right >= BANNER_MAX_WIDTH);
});

Deno.test("banner lane: rectangles and sizes that are not ordinary numbers stay finite", () => {
  for (const value of NUMERIC_EDGES) {
    const parts: CanvasInset[] = [
      { rect: { x: value, y: value, w: value, h: value }, edge: "right" },
      { rect: { x: value, y: 0, w: 10, h: 10 }, edge: "left" },
      { rect: { x: 0, y: value, w: 10, h: 10 }, edge: "top" },
    ];
    for (const viewport of [VIEWPORT, { width: value, height: value }]) {
      const lane = bannerLane(viewport, parts);
      for (const offset of [lane.left, lane.right, lane.top]) {
        assert(Number.isFinite(offset) && offset >= 0, `${value}: ${JSON.stringify(lane)}`);
      }
    }
  }
});

Deno.test("banner lane: a part beyond the canvas gives the whole canvas", () => {
  const off: CanvasInset = { rect: { x: -400, y: 8, w: 360, h: 704 }, edge: "right" };
  assertEquals(bannerLane(VIEWPORT, [off]), WHOLE);
  const past: CanvasInset = { rect: { x: 1_500, y: 8, w: 360, h: 704 }, edge: "left" };
  assertEquals(bannerLane(VIEWPORT, [past]), WHOLE);
});

Deno.test("banner lane: a part under a prototype name is an ordinary part", () => {
  const insets = new CanvasInsets();
  insets.register("__proto__", HISTORY);
  insets.register("constructor", RAIL);
  const lane = bannerLane(VIEWPORT, insets.list());
  assertEquals(lane.left, 12 + 46 + BANNER_GUTTER);
  assertEquals(lane.right, 1_280 - 912 + BANNER_GUTTER);
  insets.register("__proto__", null);
  assertEquals(bannerLane(VIEWPORT, insets.list()).right, BANNER_GUTTER);
});

Deno.test("physical edge: start and end swap right to left, the rest stay", () => {
  assertEquals(physicalEdge("left", "rtl"), "right");
  assertEquals(physicalEdge("right", "rtl"), "left");
  for (const edge of ["top", "bottom", "none"] as const) {
    assertEquals(physicalEdge(edge, "rtl"), edge);
  }
  for (const edge of ["left", "right", "top", "bottom", "none"] as const) {
    assertEquals(physicalEdge(edge, "ltr"), edge);
  }
});

Deno.test("physical edge: a direction that is not rtl is read as left to right", () => {
  for (const direction of ["", "RTL", "rtl ", "auto", "__proto__", "<script>", "ｒｔｌ"]) {
    assertEquals(physicalEdge("left", direction), "left", direction);
  }
});

Deno.test("lane middle: the Ask bar stays centered while it fits, and moves beside an open panel", () => {
  const whole = { left: BANNER_GUTTER, right: BANNER_GUTTER, top: BANNER_GUTTER };
  assertEquals(laneMiddle(1280, whole, 520), null, "nothing in the way: centered as ever");
  // A 480 panel 8 in from the right edge leaves the lane up to 792, less the gutter.
  const panel = { left: BANNER_GUTTER, right: 1280 - 792 + BANNER_GUTTER, top: BANNER_GUTTER };
  const moved = laneMiddle(1280, panel, 520);
  assertEquals(moved, { middle: (BANNER_GUTTER + 780) / 2, room: 780 - BANNER_GUTTER });
  // A rail at the left alone does not move a bar that clears it.
  assertEquals(laneMiddle(1280, { ...whole, left: 80 }, 520), null);
});

Deno.test("lane middle: hostile sizes keep the bar centered or inside the lane", () => {
  const whole = { left: BANNER_GUTTER, right: BANNER_GUTTER, top: BANNER_GUTTER };
  for (const width of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(laneMiddle(width, whole, 520), null, String(width));
  }
  for (const wide of NUMERIC_EDGES) {
    const place = laneMiddle(1280, { ...whole, right: 600 }, wide);
    assert(place === null || (place.room >= 0 && place.middle >= 0 && place.middle <= 1280));
  }
  // A lane narrower than the bar still holds its middle, and the bar may take only the lane.
  const narrow = laneMiddle(600, { left: 280, right: 280, top: 0 }, 520);
  assertEquals(narrow, { middle: 300, room: 40 });
});

Deno.test("joined rect: the box around the banners, and nothing for none", () => {
  assertEquals(joinedRect([]), null);
  assertEquals(
    joinedRect([{ x: 280, y: 48, w: 640, h: 68 }, { x: 300, y: 124, w: 600, h: 44 }]),
    { x: 280, y: 48, w: 640, h: 120 },
  );
  // A banner lane with nothing in it, or a banner measured while hidden, holds nothing.
  assertEquals(joinedRect([{ x: 10, y: 10, w: 0, h: 0 }]), null);
  assertEquals(joinedRect([{ x: 10, y: 10, w: 100, h: 0 }]), null);
});

Deno.test("joined rect: hostile rectangles are left out and never poison the box", () => {
  const good = { x: 280, y: 48, w: 640, h: 68 };
  for (const bad of NUMERIC_EDGES) {
    const odd = { x: bad, y: bad, w: bad, h: bad };
    const joined = joinedRect([good, odd]);
    assert(joined === null || [joined.x, joined.y, joined.w, joined.h].every(Number.isFinite));
  }
  assertEquals(joinedRect([good, { x: Number.NaN, y: 0, w: 10, h: 10 }]), good);
  assertEquals(joinedRect([good, { x: 0, y: 0, w: -5, h: 10 }]), good);
});
