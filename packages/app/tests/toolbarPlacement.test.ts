/**
 * @module
 * Tests for where the context toolbar goes (../src/toolbarPlacement.ts) and the chrome it keeps
 * clear of (../src/canvasInsets.ts): #178's numbers (16 pixels above a block, centered within a
 * pixel, below a block near the top, pinned over one taller than the screen, centered on the
 * visible half of one behind the edge, never over the tool rail), every edge and corner, 1% and
 * 400%, a 0 by 0 canvas, numbers that are not numbers, neighbors above and below, the caret's
 * line, keeping its side, and a placement well under 0.2 ms.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import type { Rect } from "@notorious/canvas";
import { type CanvasInset, CanvasInsets, safeArea, usableRect } from "../src/canvasInsets.ts";
import {
  ANCHOR_CLEARANCE,
  ANCHOR_GROWTH,
  type PlacementObstacles,
  placeToolbar,
  slidesClear,
  slideStartAlong,
  TOUCH_CLEARANCE,
} from "../src/toolbarPlacement.ts";

/**
 * The canvas the tests place on, in pixels.
 */
const VIEWPORT = { width: 1_200, height: 800 };

/**
 * A toolbar of three tools and More, as the kit draws it at its small size.
 */
const BAR = { width: 172, height: 40 };

/**
 * The tool rail along the left edge, as the board screen registers it.
 */
const RAIL: CanvasInset = { rect: { x: 16, y: 237, w: 46, h: 326 }, edge: "left" };

/**
 * Nothing to keep clear of.
 */
const CLEAR: PlacementObstacles = { chrome: [], neighbors: [], keepClear: null };

/**
 * Where the toolbar goes for a block at `rect`, with `obstacles`.
 */
function place(rect: Rect | null, obstacles: PlacementObstacles = CLEAR) {
  return placeToolbar(rect, BAR, VIEWPORT, obstacles, null);
}

/**
 * Whether two rectangles share some area.
 */
function overlaps(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w &&
    one.y < other.y + other.h && other.y < one.y + one.h;
}

Deno.test("toolbar placement: 46 pixels above a block in the middle, 16 clear of its top dot at hover size, centered within 1 pixel", () => {
  const block = { x: 500, y: 400, w: 220, h: 200 };
  const placed = place(block);
  assert(placed !== null);
  assertEquals(placed.side, "above");
  assertEquals(placed.y + BAR.height, block.y - ANCHOR_GROWTH - ANCHOR_CLEARANCE);
  // The reference whiteboard's distance: the top dot's center 20 out, its 20 pixel hover circle to
  // 30, and 16 clear, 46 in all, as the reference whiteboard's bar sits 46 above the top dot's line
  // (#1872).
  assertEquals(block.y - (placed.y + BAR.height), 46);
  const dotOuterEdge = block.y - 20 - 20 / 2;
  assert(dotOuterEdge - (placed.y + BAR.height) >= 16, "16 clear of the top dot at its hover size");
  assert(Math.abs(placed.x + BAR.width / 2 - (block.x + block.w / 2)) <= 1);
});

Deno.test("toolbar placement: a block within 94 pixels of the top gets it 46 pixels below", () => {
  for (const top of [0, 20, 59, 93]) {
    const block = { x: 500, y: top, w: 220, h: 200 };
    const placed = place(block);
    assertEquals(placed?.side, "below", String(top));
    assertEquals(placed?.y, block.y + block.h + 46, String(top));
  }
  // Far enough down (46 to the bar, its 40 and 8 from the edge), it goes above again.
  assertEquals(place({ x: 500, y: 94, w: 220, h: 200 })?.side, "above");
});

Deno.test("toolbar placement: a block taller than the screen pins it 8 below the safe top", () => {
  const placed = place({ x: 300, y: -500, w: 400, h: 3_000 });
  assertEquals(placed?.side, "pinned");
  assertEquals(placed?.y, 8);
  // Under a chrome part along the top edge, 8 below that part.
  const banner: CanvasInset = { rect: { x: 0, y: 0, w: 1_200, h: 48 }, edge: "top" };
  const pinned = place({ x: 300, y: -500, w: 400, h: 3_000 }, { ...CLEAR, chrome: [banner] });
  assertEquals(pinned?.y, 56);
});

Deno.test("toolbar placement: a block half behind the left edge keeps it over its visible half", () => {
  const block = { x: -200, y: 400, w: 400, h: 100 };
  const placed = place(block);
  assert(placed !== null);
  assert(placed.x >= 8, `left edge ${placed.x}`);
  // Centered on the visible part of the anchor, clamped 8 in from the edge.
  const visible = { left: 0, right: block.x + block.w + ANCHOR_GROWTH };
  const center = Math.max(8 + BAR.width / 2, (visible.left + visible.right) / 2);
  assert(Math.abs(placed.x + BAR.width / 2 - center) <= 1);
  // Behind the rail: kept 8 clear of the rail's right side, centered on what shows beside it.
  const behindRail = place({ x: 0, y: 400, w: 160, h: 100 }, { ...CLEAR, chrome: [RAIL] });
  assert(behindRail !== null && behindRail.x >= RAIL.rect.x + RAIL.rect.w + 8);
});

Deno.test("toolbar placement: never over the tool rail, wherever the selection is", () => {
  for (let x = -300; x <= 1_300; x += 37) {
    for (let y = -300; y <= 900; y += 41) {
      const placed = place({ x, y, w: 120, h: 90 }, { ...CLEAR, chrome: [RAIL] });
      if (placed === null) continue;
      const bar = { x: placed.x, y: placed.y, w: BAR.width, h: BAR.height };
      assert(!overlaps(bar, RAIL.rect), `over the rail at ${x},${y}`);
      assert(bar.x >= 0 && bar.y >= 0 && bar.x + bar.w <= 1_200 && bar.y + bar.h <= 800);
    }
  }
});

Deno.test("toolbar placement: each edge and corner keeps it inside the canvas", () => {
  const spots = [
    { x: -100, y: -100 },
    { x: 1_150, y: -100 },
    { x: -100, y: 750 },
    { x: 1_150, y: 750 },
    { x: 550, y: -150 },
    { x: 550, y: 790 },
    { x: -150, y: 400 },
    { x: 1_190, y: 400 },
  ];
  for (const spot of spots) {
    const placed = place({ ...spot, w: 160, h: 160 });
    assert(placed !== null, JSON.stringify(spot));
    assert(placed.x >= 8 && placed.x + BAR.width <= 1_192, JSON.stringify(spot));
    assert(placed.y >= 8 && placed.y + BAR.height <= 792, JSON.stringify(spot));
  }
});

Deno.test("toolbar placement: wholly off screen hides it; one pixel on screen shows it", () => {
  assertEquals(place({ x: -500, y: 300, w: 100, h: 100 }), null);
  assertEquals(place({ x: 1_300, y: 300, w: 100, h: 100 }), null);
  assertEquals(place({ x: 300, y: -500, w: 100, h: 100 }), null);
  assertEquals(place({ x: 300, y: 900, w: 100, h: 100 }), null);
  assert(place({ x: -99, y: 300, w: 100, h: 100 }) !== null, "one pixel on screen");
  // A selection hidden wholly behind the rail is off the safe area too.
  assertEquals(place({ x: 10, y: 380, w: 40, h: 40 }, { ...CLEAR, chrome: [RAIL] }), null);
});

Deno.test("toolbar placement: a tiny block at 1% and a huge one at 400%", () => {
  // A 200 unit sticky at 1% is 2 pixels on screen; its grown anchor still holds the bar.
  const tiny = place({ x: 600, y: 400, w: 2, h: 2 });
  assertEquals(tiny?.side, "above");
  assertEquals(tiny?.y, 400 - 46 - BAR.height);
  // A 720 unit frame at 400% is wider and taller than the screen: pinned at the top.
  const huge = place({ x: -400, y: -300, w: 2_880, h: 1_840 });
  assertEquals(huge?.side, "pinned");
});

Deno.test("toolbar placement: a canvas of 0 by 0 and numbers that are not numbers hide it", () => {
  assertEquals(
    placeToolbar({ x: 0, y: 0, w: 10, h: 10 }, BAR, { width: 0, height: 0 }, CLEAR, null),
    null,
  );
  assertEquals(place(null), null);
  // Every numeric edge in each place a number goes: hidden, or placed at finite numbers.
  for (const value of NUMERIC_EDGES) {
    const rects = [
      { x: value, y: 300, w: 100, h: 100 },
      { x: 300, y: value, w: 100, h: 100 },
      { x: 300, y: 300, w: value, h: 100 },
      { x: 300, y: 300, w: 100, h: value },
    ];
    for (const rect of rects) {
      const placed = place(rect);
      if (placed === null) continue;
      assert(Number.isFinite(placed.x) && Number.isFinite(placed.y), String(value));
    }
    const sized = placeToolbar(
      { x: 300, y: 300, w: 100, h: 100 },
      { width: value, height: 40 },
      VIEWPORT,
      CLEAR,
      null,
    );
    if (sized !== null) assert(Number.isFinite(sized.x) && Number.isFinite(sized.y));
    const viewed = placeToolbar(
      { x: 300, y: 300, w: 100, h: 100 },
      BAR,
      { width: value, height: value },
      CLEAR,
      null,
    );
    if (viewed !== null) assert(Number.isFinite(viewed.x) && Number.isFinite(viewed.y));
  }
  assertEquals(place({ x: Number.NaN, y: 0, w: 10, h: 10 }), null);
});

Deno.test("toolbar placement: it stays above over another block, as the reference whiteboard's does (#1794)", () => {
  const block = { x: 500, y: 400, w: 220, h: 200 };
  const above = { x: 480, y: 300, w: 260, h: 80 };
  // Room above in the view: above, though it covers the block there; it flips only for no room.
  assertEquals(place(block, { ...CLEAR, neighbors: [above] })?.side, "above");
  const below = { x: 400, y: 610, w: 420, h: 120 };
  assertEquals(place(block, { ...CLEAR, neighbors: [above, below] })?.side, "above");
  // A neighbor below only changes nothing.
  assertEquals(place(block, { ...CLEAR, neighbors: [below] })?.side, "above");
  // Hostile neighbors are ignored.
  const broken = { x: Number.NaN, y: 0, w: 1, h: 1 };
  assertEquals(place(block, { ...CLEAR, neighbors: [broken] })?.side, "above");
});

Deno.test("toolbar placement: it keeps its side until that side no longer fits", () => {
  const block = { x: 500, y: 400, w: 220, h: 200 };
  // Placed below once, it stays below while below fits, even with room above.
  assertEquals(placeToolbar(block, BAR, VIEWPORT, CLEAR, "below")?.side, "below");
  // Once below runs off the canvas, it goes above.
  const low = { x: 500, y: 600, w: 220, h: 150 };
  assertEquals(placeToolbar(low, BAR, VIEWPORT, CLEAR, "below")?.side, "above");
  // A side it had last that is pinned is chosen afresh.
  assertEquals(placeToolbar(block, BAR, VIEWPORT, CLEAR, "pinned")?.side, "above");
});

Deno.test("toolbar placement: it never covers the caret's line of an edit", () => {
  const block = { x: 300, y: -200, w: 500, h: 2_000 };
  // The caret on the line where the pinned bar would go moves the bar to the safe area's foot.
  const caret = { x: 550, y: 12, w: 2, h: 20 };
  const placed = place(block, { ...CLEAR, keepClear: caret });
  assert(placed !== null);
  assert(!overlaps({ x: placed.x, y: placed.y, w: BAR.width, h: BAR.height }, caret));
  assertEquals(placed.y, 800 - 8 - BAR.height);
  // A caret above the block, where the bar would go, sends it below.
  const near = { x: 500, y: 300, w: 220, h: 100 };
  const caretAbove = { x: 600, y: 250, w: 2, h: 20 };
  assertEquals(place(near, { ...CLEAR, keepClear: caretAbove })?.side, "below");
});

Deno.test("toolbar placement: it slides off chrome floating in a corner", () => {
  const corner: CanvasInset = { rect: { x: 900, y: 16, w: 284, h: 44 }, edge: "none" };
  const block = { x: 900, y: 120, w: 260, h: 200 };
  const placed = place(block, { ...CLEAR, chrome: [corner] });
  assert(placed !== null);
  const bar = { x: placed.x, y: placed.y, w: BAR.width, h: BAR.height };
  assert(!overlaps(bar, corner.rect), JSON.stringify(placed));
  assertEquals(placed.side, "above");
});

Deno.test("toolbar placement: placing costs well under 0.2 ms", () => {
  const neighbors = Array.from({ length: 32 }, (_, index) => ({
    x: index * 37,
    y: 200 + (index % 4) * 50,
    w: 120,
    h: 40,
  }));
  const obstacles = { chrome: [RAIL], neighbors, keepClear: { x: 600, y: 300, w: 2, h: 20 } };
  const rounds = 10_000;
  const started = performance.now();
  for (let round = 0; round < rounds; round++) {
    placeToolbar({ x: 300 + (round % 50), y: 350, w: 220, h: 200 }, BAR, VIEWPORT, obstacles, null);
  }
  const each = (performance.now() - started) / rounds;
  assert(each < 0.2, `a placement took ${each} ms`);
});

Deno.test("canvas insets: parts along edges narrow the safe area; floating ones do not", () => {
  const insets = new CanvasInsets();
  let heard = 0;
  const stop = insets.subscribe(() => heard++);
  insets.register("rail", RAIL);
  insets.register("corner", { rect: { x: 900, y: 16, w: 284, h: 44 }, edge: "none" });
  insets.register("right", { rect: { x: 1_000, y: 0, w: 200, h: 800 }, edge: "right" });
  insets.register("bottom", { rect: { x: 0, y: 760, w: 1_200, h: 40 }, edge: "bottom" });
  assertEquals(safeArea(VIEWPORT, insets.list()), { x: 62, y: 0, w: 938, h: 760 });
  // The same rectangle again tells nobody; taking one away does.
  insets.register("rail", RAIL);
  assertEquals(heard, 4);
  insets.register("rail", null);
  insets.register("rail", null);
  assertEquals(heard, 5);
  stop();
  insets.register("rail", RAIL);
  assertEquals(heard, 5);
});

Deno.test("canvas insets: hostile rectangles, ids and canvases are refused or harmless", () => {
  const insets = new CanvasInsets();
  for (const id of ["__proto__", "constructor", "toString"]) {
    insets.register(id, { rect: { x: 0, y: 0, w: 10, h: 10 }, edge: "left" });
  }
  assertEquals(insets.list().length, 3);
  assertEquals(Reflect.get({}, "rect"), undefined);
  for (const value of NUMERIC_EDGES) {
    const rect = { x: value, y: 0, w: 10, h: 10 };
    if (!usableRect(rect)) insets.register("bad", { rect, edge: "left" });
  }
  assertEquals(insets.list().length, 3, "a rectangle that is not finite is never kept");
  assertEquals(safeArea({ width: Number.NaN, height: -5 }, []), { x: 0, y: 0, w: 0, h: 0 });
  assertEquals(usableRect(null), false);
  assertEquals(usableRect({ x: 0, y: 0, w: -1, h: 1 }), false);
});

Deno.test("toolbar placement: a finger keeps it 16 pixels further from the selection (#233)", () => {
  const block = { x: 500, y: 400, w: 220, h: 200 };
  const placed = place(block, { ...CLEAR, clearance: TOUCH_CLEARANCE });
  assert(placed !== null);
  assertEquals(placed.side, "above");
  assertEquals(block.y - (placed.y + BAR.height), 46 + TOUCH_CLEARANCE);
  // Below the selection the same room is kept.
  const low = place({ x: 500, y: 40, w: 220, h: 200 }, { ...CLEAR, clearance: TOUCH_CLEARANCE });
  assert(low !== null);
  assertEquals(low.side, "below");
  assertEquals(low.y - 240, 46 + TOUCH_CLEARANCE);
  // A clearance that is not a number above 0 is none, and a huge one is held to 64.
  for (const clearance of [Number.NaN, -16, 0, Number.NEGATIVE_INFINITY]) {
    assertEquals(place(block, { ...CLEAR, clearance }), place(block), String(clearance));
  }
  const huge = place(block, { ...CLEAR, clearance: 1e9 });
  assert(huge !== null && block.y - (huge.y + BAR.height) <= 46 + 64);
});

Deno.test("toolbar placement: a banner part registered as floating chrome keeps the bar off the banner (#3135)", () => {
  // A 640 wide banner centered on the canvas, 68 tall, under the top islands.
  const banner: CanvasInset = { rect: { x: 280, y: 48, w: 640, h: 68 }, edge: "none" };
  // A block just under the banner: the bar above it would land on the banner, so it goes below.
  const block = { x: 500, y: 150, w: 220, h: 100 };
  const placed = place(block, { chrome: [banner], neighbors: [], keepClear: null });
  assert(placed !== null);
  assert(!overlaps({ x: placed.x, y: placed.y, w: BAR.width, h: BAR.height }, banner.rect));
  // With no banner registered the same block gets its bar above, over the banner's place.
  const unregistered = place(block);
  assert(unregistered !== null);
  assertEquals(unregistered.side, "above");
});

/**
 * The chrome of a 1280 by 820 window with the sidebar open, as the Tester measured it (#3976), in
 * the canvas's own pixels: the board name pill and the comment button at the top, the minimap and
 * zoom card at the bottom end corner, the chat bar along the foot, the tool rail on the left.
 */
const NARROW_WINDOW = {
  viewport: { width: 992, height: 772 },
  bar: { width: 857, height: 44 },
  pill: { x: 12, y: 12, w: 262, h: 40 },
  comment: { x: 940, y: 12, w: 40, h: 40 },
  chrome(): readonly CanvasInset[] {
    const floating = (rect: Rect): CanvasInset => ({ rect, edge: "none" });
    return [
      { rect: { x: 8, y: 160, w: 48, h: 460 }, edge: "left" },
      floating(this.pill),
      floating(this.comment),
      floating({ x: 746, y: 538, w: 238, h: 226 }),
      floating({ x: 218, y: 714, w: 520, h: 50 }),
    ];
  },
};

Deno.test("toolbar placement: a bar too wide to slide beside the board name goes under it, not over it (#3976)", () => {
  const { viewport, bar, chrome } = NARROW_WINDOW;
  const selection = { x: 100, y: -300, w: 600, h: 1_800 };
  const placed = placeToolbar(selection, bar, viewport, {
    chrome: chrome.call(NARROW_WINDOW),
    neighbors: [],
    keepClear: null,
  }, null);
  assert(placed !== null);
  const box = { x: placed.x, y: placed.y, w: bar.width, h: bar.height };
  for (const part of chrome.call(NARROW_WINDOW)) {
    if (part.edge === "none") assert(!overlaps(box, part.rect), JSON.stringify([placed, part]));
  }
  assertEquals(placed.side, "pinned");
  // Under the pill, 8 pixels clear of it, and inside the canvas.
  assertEquals(placed.y, 12 + 40 + 8);
  assert(placed.x >= 0 && placed.x + bar.width <= viewport.width);
});

Deno.test("toolbar placement: lowering under chrome never covers the caret or leaves the canvas (#3976)", () => {
  const { viewport, bar, pill } = NARROW_WINDOW;
  const chrome = NARROW_WINDOW.chrome();
  const selection = { x: 100, y: -300, w: 600, h: 1_800 };
  // A caret where the lowered bar would go: the bar keeps its old place rather than cover it.
  const caret = { x: 300, y: pill.y + pill.h + 10, w: 2, h: 20 };
  const covered = placeToolbar(selection, bar, viewport, {
    chrome,
    neighbors: [],
    keepClear: caret,
  }, null);
  assert(covered !== null);
  assertEquals(covered.side, "pinned");
  assert(!overlaps({ x: covered.x, y: covered.y, w: bar.width, h: bar.height }, caret));
  // A canvas with no room under the chrome for the bar still answers a placement, never throws.
  const short = { width: 992, height: 80 };
  const squeezed = placeToolbar(
    selection,
    bar,
    short,
    { chrome, neighbors: [], keepClear: null },
    null,
  );
  assert(squeezed === null || Number.isFinite(squeezed.y));
  // Chrome with no usable rectangle is left out.
  const hostile: CanvasInset = { rect: { x: Number.NaN, y: 0, w: 10, h: 10 }, edge: "none" };
  const fine = placeToolbar(selection, bar, viewport, {
    chrome: [hostile],
    neighbors: [],
    keepClear: null,
  }, null);
  assertEquals(fine?.y, 8);
});

Deno.test("toolbar placement: a way beside the selection is clear, one over it is not (#4431)", () => {
  const block = { x: 500, y: 300, w: 200, h: 200 };
  const above = { x: 514, y: 206, w: 172, h: 40 };
  const below = { ...above, y: 546 };
  assert(slidesClear({ x: 100, y: 206 }, above, block), "along the row above it");
  assert(slidesClear({ x: 514, y: 20 }, above, block), "down to it from above");
  assert(slidesClear(above, above, block), "no way at all, where it rests");
  assertFalse(slidesClear(below, above, block), "from below it to above it");
  assertFalse(slidesClear(above, below, block), "and the other way");
  assertFalse(slidesClear({ x: 100, y: 700 }, above, block), "up past its corner");
  assertFalse(slidesClear({ x: 514, y: 380 }, above, block), "from over it");
  assertFalse(slidesClear(above, { ...above, y: 380 }, block), "to a place over it, as pinned is");
});

Deno.test("toolbar placement: a way is clear up to the selection's edge and no further (#4431)", () => {
  const block = { x: 500, y: 300, w: 200, h: 200 };
  // The bar passes on the left, its right edge against the selection's left one.
  const edge = block.x - BAR.width;
  for (const [x, clear] of [[edge, true], [edge + 0.5, false]] as const) {
    const to = { x, y: 100, w: BAR.width, h: BAR.height };
    assertEquals(slidesClear({ x, y: 800 }, to, block), clear, String(x));
  }
});

Deno.test("toolbar placement: hostile: a way with a number that is not one is never clear (#4431)", () => {
  const block = { x: 500, y: 300, w: 200, h: 200 };
  const above = { x: 514, y: 206, w: 172, h: 40 };
  const bad = Number.NaN;
  assertFalse(slidesClear({ x: bad, y: bad }, above, block), "from it");
  assertFalse(slidesClear({ x: 514, y: 800 }, { ...above, y: bad }, block), "to it");
  assertFalse(slidesClear({ x: 514, y: 800 }, above, { ...block, x: bad }), "past it");
  // Every edge answers, whichever way, and never throws.
  for (const edge of NUMERIC_EDGES) {
    assertEquals(typeof slidesClear({ x: edge, y: edge }, above, block), "boolean", String(edge));
  }
});

Deno.test("toolbar placement: along its row it passes only over what it covers at an end (#4431)", () => {
  const from = { x: 300, y: 8, w: 400, h: 48 };
  const start = (x: number, w: number, y = 8) => slideStartAlong(from, { x, y, w, h: 48 });
  assertEquals(start(350, 400), { x: 300, y: 8 }, "as wide: from where it was");
  assertEquals(start(250, 400), { x: 300, y: 8 }, "to the left as to the right");
  assertEquals(start(400, 200), { x: 300, y: 8 }, "narrower: from where it was");
  assertEquals(start(200, 600), { x: 200, y: 8 }, "wider about its middle: there at once");
  assertEquals(start(150, 600), { x: 150, y: 8 }, "wider to the left: there at once");
  assertEquals(start(250, 500), { x: 250, y: 8 });
  assertEquals(start(320, 500), { x: 300, y: 8 }, "wider to the right: from where it was");
  assertEquals(start(700, 400), { x: 300, y: 8 }, "the places meet at an edge");
  assertEquals(start(701, 400), null, "a pixel of the block is between them");
  assertEquals(start(-101, 400), null, "on the other side too");
  assertEquals(start(350, 400, 9), null, "another row");
});

Deno.test("toolbar placement: hostile: a slide along a row keeps between its ends or is refused (#4431)", () => {
  const whole = { x: 300, y: 8, w: 400, h: 48 };
  for (const edge of NUMERIC_EDGES) {
    for (const part of ["x", "y", "w"] as const) {
      const odd = { ...whole, [part]: edge };
      for (const [from, to] of [[odd, whole], [whole, odd]] as const) {
        const start = slideStartAlong(from, to);
        const says = `${part} ${edge}`;
        if (Number.isNaN(edge)) assertEquals(start, null, says);
        // It never starts further along than where it was, nor at a place that is no number.
        assert(start === null || (Number.isFinite(start.x) && start.x <= from.x), says);
      }
    }
  }
});
