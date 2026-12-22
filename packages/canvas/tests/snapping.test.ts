import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import type { Rect } from "../src/camera.ts";
import {
  SNAP_DISTANCE,
  type SnapGuide,
  snapMove,
  snapResize,
  SnapTargets,
} from "../src/snapping.ts";

/**
 * Edges for a resize that drags only the named ones.
 */
function dragging(...names: ("left" | "right" | "top" | "bottom")[]) {
  return {
    left: names.includes("left"),
    right: names.includes("right"),
    top: names.includes("top"),
    bottom: names.includes("bottom"),
  };
}

/**
 * A repeatable sequence of numbers between 0 and 1, so a failing case can be replayed.
 */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The start, center and end lines of a rectangle on one axis.
 */
function linesOf(rect: Rect, axis: "x" | "y"): number[] {
  const start = axis === "x" ? rect.x : rect.y;
  const size = axis === "x" ? rect.w : rect.h;
  return [start, start + size / 2, start + size];
}

/**
 * The snapped offset on one axis by looking at every pair of lines, to check the binary
 * search against.
 */
function scannedOffset(
  rects: readonly Rect[],
  moving: Rect,
  axis: "x" | "y",
  offset: number,
  threshold: number,
): number {
  let best = { distance: Number.POSITIVE_INFINITY, line: Number.POSITIVE_INFINITY, offset };
  const shifted = axis === "x"
    ? { ...moving, x: moving.x + offset }
    : { ...moving, y: moving.y + offset };
  const targetLines = rects.flatMap((rect) => linesOf(rect, axis));
  for (const line of targetLines) {
    for (const own of linesOf(shifted, axis)) {
      const distance = Math.abs(line - own);
      if (distance > threshold) continue;
      if (distance < best.distance || (distance === best.distance && line < best.line)) {
        best = { distance, line, offset: offset + line - own };
      }
    }
  }
  return best.offset;
}

Deno.test("snapping: the snap reach is 6 screen pixels", () => {
  assertEquals(SNAP_DISTANCE, 6);
});

Deno.test("snapping: targets find the nearest line, the lower one on a tie", () => {
  const targets = new SnapTargets([
    { x: 0, y: 0, w: 100, h: 50 },
    { x: 200, y: 300, w: 20, h: 20 },
  ]);
  assertEquals(targets.size, 2);
  assertEquals(targets.nearest("x", 52, 5), 50);
  assertEquals(targets.nearest("x", 97, 5), 100);
  assertEquals(targets.nearest("x", 106, 5), undefined);
  // 205 is 5 from both 200 and 210: the lower line wins.
  assertEquals(targets.nearest("x", 205, 5), 200);
  assertEquals(targets.nearest("y", 24, 2), 25);
  assertEquals(targets.nearest("y", 318, 2), 320);
  // A value exactly at the threshold still reaches.
  assertEquals(targets.nearest("x", 95, 5), 100);
});

Deno.test("snapping: blocks on the same line merge into one span", () => {
  const targets = new SnapTargets([
    { x: 10, y: 0, w: 20, h: 10 },
    { x: 10, y: 500, w: 40, h: 10 },
    { x: -30, y: -200, w: 40, h: 10 },
  ]);
  assertEquals(targets.span("x", 10), { from: -200, to: 510 });
  assertEquals(targets.span("x", 20), { from: 0, to: 10 });
  assertEquals(targets.span("x", 11), undefined);
  assertEquals(targets.span("y", 505), { from: 10, to: 50 });
  assertEquals(targets.span("x", Number.NaN), undefined);
});

Deno.test("snapping: unusable rectangles are left out of the targets", () => {
  const hostile = [
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: Number.POSITIVE_INFINITY, w: 10, h: 10 },
    { x: 0, y: 0, w: Number.NEGATIVE_INFINITY, h: 10 },
    { x: Number.MAX_VALUE, y: 0, w: Number.MAX_VALUE, h: 10 },
    null,
    undefined,
    "rect",
    { x: "5", y: 0, w: 10, h: 10 },
    ...VALUE_EDGES,
  ];
  // Entries that are not rectangles go around the types, as a stored board's could.
  const targets: SnapTargets = Reflect.construct(SnapTargets, [[
    ...hostile,
    { x: 40, y: 0, w: 10, h: 10 },
  ]]);
  assertEquals(targets.size, 1);
  assertEquals(targets.nearest("x", 41, 5), 40);
  assertEquals(new SnapTargets([]).size, 0);
  assertEquals(new SnapTargets([]).nearest("x", 0, 5), undefined);
  assertEquals(Reflect.construct(SnapTargets, ["not a list"]).size, 0);
});

Deno.test("snapping: a negative size is read as a rectangle drawn the other way", () => {
  const targets = new SnapTargets([{ x: 100, y: 100, w: -40, h: -20 }]);
  assertEquals(targets.nearest("x", 61, 2), 60);
  assertEquals(targets.nearest("x", 81, 2), 80);
  assertEquals(targets.nearest("y", 79, 2), 80);
  assertEquals(targets.span("x", 60), { from: 80, to: 100 });
});

Deno.test("snapping: nearest refuses values and thresholds it cannot use", () => {
  const targets = new SnapTargets([{ x: 0, y: 0, w: 10, h: 10 }]);
  for (const value of NUMERIC_EDGES) {
    const nearest = targets.nearest("x", value, 5);
    assert(nearest === undefined || Number.isFinite(nearest), String(value));
    const usable = Number.isFinite(value) && value > 0;
    if (!usable) assertEquals(targets.nearest("x", 0, value), undefined, String(value));
  }
});

Deno.test("snapping: a move snaps its left, center or right line to a target's", () => {
  const targets = new SnapTargets([{ x: 100, y: 0, w: 50, h: 50 }]);
  const moving = { x: 0, y: 200, w: 20, h: 20 };
  // Left onto left.
  assertEquals(snapMove(targets, moving, 101, 0, 6).dx, 100);
  // Center onto center: 125 minus half of 20.
  assertEquals(snapMove(targets, moving, 113, 0, 6).dx, 115);
  // Right onto left.
  assertEquals(snapMove(targets, moving, 82, 0, 6).dx, 80);
  // Left onto right.
  assertEquals(snapMove(targets, moving, 147, 0, 6).dx, 150);
  // Out of reach: the raw offset stands.
  assertEquals(snapMove(targets, moving, 60, 0, 6).dx, 60);
});

Deno.test("snapping: each axis snaps on its own", () => {
  const targets = new SnapTargets([{ x: 100, y: 100, w: 50, h: 50 }]);
  const moving = { x: 0, y: 0, w: 10, h: 10 };
  const both = snapMove(targets, moving, 98, 148, 6);
  assertEquals([both.dx, both.dy], [100, 150]);
  const onlyY = snapMove(targets, moving, 40, 103, 6);
  assertEquals([onlyY.dx, onlyY.dy], [40, 100]);
  assert(onlyY.guides.every((guide) => guide.axis === "y"));
});

Deno.test("snapping: the smaller adjustment wins, then the lower line", () => {
  // Moving lines at 100, 105 and 110 after the raw offset.
  const moving = { x: 0, y: 0, w: 10, h: 10 };
  const nearer = new SnapTargets([
    { x: 97, y: 500, w: 1, h: 1 },
    { x: 111, y: 500, w: 1, h: 1 },
  ]);
  // 110 to 111 is 1, nearer than 100 to 98.
  assertEquals(snapMove(nearer, moving, 100, 0, 6).dx, 101);
  const tied = new SnapTargets([
    { x: 78, y: 500, w: 20, h: 20 },
    { x: 102, y: 500, w: 20, h: 20 },
  ]);
  // 100 to 98 and 110 to 112 are both 2 away: the lower line, 98, wins.
  assertEquals(snapMove(tied, moving, 100, 0, 6).dx, 98);
});

Deno.test("snapping: guides cover the moving block and every block on the line", () => {
  const targets = new SnapTargets([
    { x: 100, y: 0, w: 50, h: 20 },
    { x: 100, y: 400, w: 80, h: 20 },
    { x: 60, y: -100, w: 40, h: 20 },
  ]);
  const result = snapMove(targets, { x: 0, y: 0, w: 30, h: 30 }, 102, 200, 6);
  assertEquals(result.dx, 100);
  const expected: SnapGuide = { axis: "x", position: 100, from: -100, to: 420 };
  assertEquals(result.guides.filter((guide) => guide.axis === "x"), [expected]);
});

Deno.test("snapping: every alignment that holds after the snap is drawn", () => {
  // The two targets share the moving block's width, so left, center and right all align.
  const targets = new SnapTargets([{ x: 0, y: 0, w: 40, h: 10 }, { x: 0, y: 100, w: 40, h: 10 }]);
  const result = snapMove(targets, { x: 500, y: 300, w: 40, h: 40 }, -498, -250, 6);
  assertEquals(result.dx, -500);
  const vertical = result.guides.filter((guide) => guide.axis === "x");
  assertEquals(vertical.map((guide) => guide.position), [0, 20, 40]);
  assert(vertical.every((guide) => guide.from === 0 && guide.to === 110));
});

Deno.test("snapping: a block with no width draws one guide, not three", () => {
  const targets = new SnapTargets([{ x: 50, y: 0, w: 0, h: 10 }]);
  const result = snapMove(targets, { x: 0, y: 100, w: 0, h: 0 }, 52, 0, 6);
  assertEquals(result.dx, 50);
  assertEquals(result.guides, [{ axis: "x", position: 50, from: 0, to: 100 }]);
});

Deno.test("snapping: a move with nothing to snap to keeps its offset", () => {
  const empty = new SnapTargets([]);
  assertEquals(snapMove(empty, { x: 0, y: 0, w: 10, h: 10 }, 13.5, -2, 6), {
    dx: 13.5,
    dy: -2,
    guides: [],
    spacing: [],
  });
});

Deno.test("snapping: a threshold that is not finite and positive turns snapping off", () => {
  const targets = new SnapTargets([{ x: 0, y: 0, w: 10, h: 10 }]);
  const moving = { x: 0, y: 0, w: 10, h: 10 };
  for (const threshold of [...NUMERIC_EDGES, -6, Number.NaN]) {
    if (Number.isFinite(threshold) && threshold > 0) continue;
    assertEquals(snapMove(targets, moving, 1, 1, threshold), {
      dx: 1,
      dy: 1,
      guides: [],
      spacing: [],
    });
    const resize = snapResize(targets, moving, dragging("right"), threshold);
    assertStrictEquals(resize.rect, moving);
    assertEquals(resize.guides, []);
  }
  assertEquals(Reflect.apply(snapMove, undefined, [targets, moving, 1, 1, "6"]).dx, 1);
});

Deno.test("snapping: with snapping off a resize still keeps the minimum size", () => {
  const targets = new SnapTargets([{ x: 0, y: 0, w: 10, h: 10 }]);
  for (const threshold of [0, -6, Number.NaN, Number.POSITIVE_INFINITY]) {
    // A target edge 0.5 away does not pull, but the height of 0.2 still grows to 1.
    const thin = snapResize(targets, { x: 10.5, y: 0, w: 20, h: 0.2 }, dragging("left"), threshold);
    assertEquals(thin, { rect: { x: 10.5, y: 0, w: 20, h: 1 }, guides: [], sizes: [] });
    // A negative width comes back drawn the right way round.
    const flipped = snapResize(targets, { x: 30, y: 0, w: -20, h: 5 }, dragging("left"), threshold);
    assertEquals(flipped.rect, { x: 10, y: 0, w: 20, h: 5 });
  }
});

Deno.test("snapping: a resize dragged across the far edge snaps the edge under the pointer", () => {
  // The right edge stays at 100; the left handle was dragged past it to 120.
  const targets = new SnapTargets([
    { x: 98, y: 500, w: 0, h: 10 },
    { x: 122, y: 500, w: 0, h: 10 },
  ]);
  const crossed = snapResize(targets, { x: 120, y: 0, w: -20, h: 10 }, dragging("left"), 6);
  assertEquals(crossed.rect, { x: 100, y: 0, w: 22, h: 10 });
  assertEquals(crossed.guides, [{ axis: "x", position: 122, from: 0, to: 510 }]);
  // The same for a top handle dragged below the bottom edge at 50, to 61.
  const rows = new SnapTargets([{ x: 500, y: 63, w: 10, h: 0 }]);
  const below = snapResize(rows, { x: 0, y: 61, w: 10, h: -11 }, dragging("top"), 6);
  assertEquals(below.rect, { x: 0, y: 50, w: 10, h: 13 });
  // Crossed by less than 1: the fixed edge stays and the block is 1 wide.
  const close = snapResize(
    new SnapTargets([]),
    { x: 100.5, y: 0, w: -0.5, h: 10 },
    dragging("left"),
    6,
  );
  assertEquals(close.rect, { x: 100, y: 0, w: 1, h: 10 });
});

Deno.test("snapping: a snap far from the origin still draws its guide", () => {
  const targets = new SnapTargets([{ x: 0.3, y: 0, w: 10, h: 10 }]);
  for (const start of [1e6, 1e9, 1e12]) {
    // Rounding lands the moved block a little off 0.3, further the larger the start.
    const result = snapMove(targets, { x: start, y: 0, w: 10, h: 10 }, -start + 1, 0, 6);
    assert(Math.abs(start + result.dx - 0.3) < 1e-3, String(start));
    const vertical = result.guides.filter((guide) => guide.axis === "x");
    assertEquals(vertical.length, 3, String(start));
  }
});

Deno.test("snapping: a visible miss at large coordinates is not drawn as aligned", () => {
  const targets = new SnapTargets([{ x: 1e9, y: 0, w: 10, h: 10 }]);
  // Half a unit off at 1e9, with a threshold too small to snap it.
  const result = snapMove(targets, { x: 0, y: 100, w: 10, h: 10 }, 1e9 + 0.5, 0, 0.1);
  assertEquals(result.dx, 1e9 + 0.5);
  assertEquals(result.guides, []);
  assertEquals(targets.span("x", 1e9 + 0.5), undefined);
  assertEquals(targets.span("x", 1e9), { from: 0, to: 10 });
});

Deno.test("snapping: span ignores a scale it cannot use", () => {
  const targets = new SnapTargets([{ x: 0, y: 0, w: 10, h: 10 }]);
  // A non-finite scale is ignored, so the exact line is still found and no crash follows.
  for (const scale of NUMERIC_EDGES) {
    assertEquals(targets.span("x", 0, scale), { from: 0, to: 10 }, String(scale));
  }
  assertEquals(targets.span("x", 5, Number.NaN), { from: 0, to: 10 });
  assertEquals(targets.span("x", 4, Number.POSITIVE_INFINITY), undefined);
});

Deno.test("snapping: lines at zero and negative zero merge into one line at zero", () => {
  const targets = new SnapTargets([{ x: -0, y: 0, w: 0, h: 0 }, { x: 0, y: 5, w: 0, h: 0 }]);
  assert(Object.is(targets.nearest("x", 1, 2), 0));
  assert(Object.is(targets.nearest("x", -1, 2), 0));
  assertEquals(targets.span("x", -0), { from: 0, to: 5 });
});

Deno.test("snapping: holes and duplicates in the target list are handled", () => {
  // Holes at 0 and 2, made by setting only the other places.
  const sparse: Rect[] = [];
  sparse[1] = { x: 10, y: 0, w: 10, h: 10 };
  sparse[3] = { x: 10, y: 0, w: 10, h: 10 };
  const targets = new SnapTargets(sparse);
  assertEquals(targets.size, 2);
  assertEquals(targets.span("x", 10), { from: 0, to: 10 });
  assertEquals(targets.nearest("x", 13, 6), 15);
});

Deno.test("snapping: a move that is not finite is returned untouched", () => {
  const targets = new SnapTargets([{ x: 0, y: 0, w: 10, h: 10 }]);
  const moving = { x: 0, y: 0, w: 10, h: 10 };
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const offset = snapMove(targets, moving, value, 1, 6);
    assert(Object.is(offset.dx, value) && offset.dy === 1 && offset.guides.length === 0);
    const bad = snapMove(targets, { ...moving, w: value }, 1, 1, 6);
    assertEquals(bad, { dx: 1, dy: 1, guides: [], spacing: [] });
  }
  const missing = Reflect.apply(snapMove, undefined, [targets, null, 2, 2, 6]);
  assertEquals(missing, { dx: 2, dy: 2, guides: [], spacing: [] });
  const overflow = snapMove(targets, { x: Number.MAX_VALUE, y: 0, w: 10, h: 10 }, 1e308, 0, 6);
  assertEquals(overflow.dx, 1e308);
});

Deno.test("snapping: numbers at the edges never crash or give a non-finite offset", () => {
  const targets = new SnapTargets([
    { x: -Number.MAX_SAFE_INTEGER, y: 0, w: 10, h: 10 },
    { x: 1e300, y: -1e300, w: 1e300, h: 1e300 },
    { x: 0, y: 0, w: Number.MIN_VALUE, h: 0 },
  ]);
  for (const value of NUMERIC_EDGES) {
    for (const threshold of [6, 1e308, Number.MAX_VALUE]) {
      const moved = snapMove(targets, { x: value, y: value, w: 10, h: 10 }, 3, value, threshold);
      if (Number.isFinite(value)) assert(Number.isFinite(moved.dx), `${value} ${threshold}`);
      const resized = snapResize(
        targets,
        { x: 0, y: 0, w: value, h: 5 },
        dragging("right", "top"),
        threshold,
      );
      if (Number.isFinite(value)) assert(resized.rect.w >= 1 && resized.rect.h >= 1);
      if (Number.isFinite(value)) assert(Number.isFinite(resized.rect.w), `${value}`);
    }
  }
});

Deno.test("snapping: a resize snaps only the dragged edges", () => {
  const targets = new SnapTargets([{ x: 200, y: 0, w: 100, h: 100 }]);
  const right = snapResize(targets, { x: 0, y: 500, w: 197, h: 50 }, dragging("right"), 6);
  assertEquals(right.rect, { x: 0, y: 500, w: 200, h: 50 });
  assertEquals(right.guides, [{ axis: "x", position: 200, from: 0, to: 550 }]);
  const left = snapResize(targets, { x: 248, y: 500, w: 100, h: 50 }, dragging("left"), 6);
  assertEquals(left.rect, { x: 250, y: 500, w: 98, h: 50 });
  // The right edge at 297 is near 300, but it is not being dragged.
  const still = snapResize(targets, { x: 0, y: 500, w: 297, h: 50 }, dragging("left"), 6);
  assertEquals(still.rect, { x: 0, y: 500, w: 297, h: 50 });
  assertEquals(still.guides, []);
  const bottom = snapResize(targets, { x: 500, y: 0, w: 20, h: 96 }, dragging("bottom"), 6);
  assertEquals(bottom.rect, { x: 500, y: 0, w: 20, h: 100 });
  assertEquals(bottom.guides, [{ axis: "y", position: 100, from: 200, to: 520 }]);
});

Deno.test("snapping: a corner resize snaps both of its edges", () => {
  const targets = new SnapTargets([{ x: 100, y: 100, w: 10, h: 10 }]);
  const result = snapResize(targets, { x: 0, y: 0, w: 98, h: 112 }, dragging("right", "bottom"), 6);
  assertEquals(result.rect, { x: 0, y: 0, w: 100, h: 110 });
  assertEquals(result.guides.map((guide) => [guide.axis, guide.position]), [["x", 100], [
    "y",
    110,
  ]]);
});

Deno.test("snapping: a resize does not snap the center line", () => {
  // The center of the resized block, at 51, is 1 from a target line, but centers do not snap.
  const targets = new SnapTargets([{ x: 50, y: 500, w: 0, h: 10 }]);
  const result = snapResize(targets, { x: 0, y: 0, w: 102, h: 10 }, dragging("right"), 6);
  assertEquals(result.rect.w, 102);
  assertEquals(result.guides, []);
});

Deno.test("snapping: a resize never leaves a block thinner than 1", () => {
  const targets = new SnapTargets([{ x: 2, y: 0, w: 10, h: 10 }]);
  // Snapping the left edge to 2 would leave 0.7: the snap is dropped.
  const dropped = snapResize(targets, { x: 1.5, y: 20, w: 1.2, h: 10 }, dragging("left"), 6);
  assertEquals(dropped.rect, { x: 1.5, y: 20, w: 1.2, h: 10 });
  // The pointer asks for less than 1: the dragged edge stops 1 from the other.
  const left = snapResize(
    new SnapTargets([]),
    { x: 9.5, y: 0, w: 0.5, h: 10 },
    dragging("left"),
    6,
  );
  assertEquals(left.rect, { x: 9, y: 0, w: 1, h: 10 });
  const right = snapResize(new SnapTargets([]), { x: 5, y: 0, w: 0, h: 10 }, dragging("right"), 6);
  assertEquals(right.rect, { x: 5, y: 0, w: 1, h: 10 });
  const flat = snapResize(new SnapTargets([]), { x: 5, y: 5, w: 10, h: 0.25 }, dragging("top"), 6);
  assertEquals(flat.rect, { x: 5, y: 4.25, w: 10, h: 1 });
});

Deno.test("snapping: a resize refuses rectangles and edges it cannot use", () => {
  const targets = new SnapTargets([{ x: 0, y: 0, w: 10, h: 10 }]);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const rect = { x: value, y: 0, w: 10, h: 10 };
    const result = snapResize(targets, rect, dragging("left"), 6);
    assertStrictEquals(result.rect, rect);
    assertEquals(result.guides, []);
  }
  const rect = { x: 1, y: 1, w: 10, h: 10 };
  for (const edges of [null, undefined, "left", 1]) {
    const result = Reflect.apply(snapResize, undefined, [targets, rect, edges, 6]);
    assertStrictEquals(result.rect, rect);
  }
  // Edge flags that are not exactly true do not drag.
  const truthy = { left: 1, right: "yes", top: {}, bottom: [] };
  assertEquals(Reflect.apply(snapResize, undefined, [targets, rect, truthy, 6]).rect, rect);
});

Deno.test("snapping: prototype-shaped input leaves Object.prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    const parsed = JSON.parse(
      '[{"x": 0, "y": 0, "w": 10, "h": 10, "__proto__": {"polluted": true}}]',
    );
    const named = PROTOTYPE_WORDS.map((word, index) => ({
      [word]: 1,
      x: index * 20,
      y: 0,
      w: 10,
      h: 10,
    }));
    const targets = new SnapTargets([...parsed, ...named]);
    assertEquals(targets.size, 1 + PROTOTYPE_WORDS.length);
    const result = snapMove(targets, { x: 0, y: 0, w: 10, h: 10 }, 21, 1, 6);
    assertEquals([result.dx, result.dy], [20, 0]);
    const edges = JSON.parse('{"__proto__": {"left": true}, "right": true}');
    assertEquals(snapResize(targets, { x: 0, y: 50, w: 8, h: 4 }, edges, 6).rect.w, 10);
  });
});

Deno.test("snapping: the binary search agrees with a scan of every line", () => {
  const random = seededRandom(7);
  for (let round = 0; round < 200; round++) {
    const rects: Rect[] = [];
    const count = Math.floor(random() * 30);
    for (let i = 0; i < count; i++) {
      const w = Math.floor(random() * 6) * 2;
      const h = Math.floor(random() * 6) * 2;
      rects.push({ x: Math.floor(random() * 200), y: Math.floor(random() * 200), w, h });
    }
    const targets = new SnapTargets(rects);
    const moving = { x: 0, y: 0, w: Math.floor(random() * 10) * 2, h: 4 };
    const dx = Math.floor(random() * 200);
    const dy = Math.floor(random() * 200);
    const threshold = 1 + Math.floor(random() * 6);
    const result = snapMove(targets, moving, dx, dy, threshold);
    // An axis an equal gap caught (#986) is that snap's, checked in spacingGuides.test.ts.
    const spaced = (axis: "x" | "y") => result.spacing.some((guide) => guide.axis === axis);
    if (!spaced("x")) {
      assertEquals(result.dx, scannedOffset(rects, moving, "x", dx, threshold), `round ${round}`);
    }
    if (!spaced("y")) {
      assertEquals(result.dy, scannedOffset(rects, moving, "y", dy, threshold), `round ${round}`);
    }

    // Every guide sits on a line both the moved block and some target have.
    const placed = { ...moving, x: moving.x + result.dx, y: moving.y + result.dy };
    for (const guide of result.guides) {
      assert(linesOf(placed, guide.axis).includes(guide.position));
      assert(rects.some((rect) => linesOf(rect, guide.axis).includes(guide.position)));
    }
  }
});

Deno.test("snapping: every snap at any scale draws a guide on its axis", () => {
  const random = seededRandom(11);
  for (let round = 0; round < 300; round++) {
    const scale = 10 ** Math.floor(random() * 13);
    const rects: Rect[] = [];
    for (let i = 0; i < 10; i++) {
      rects.push({ x: random() * scale, y: random() * scale, w: random() * 50, h: random() * 50 });
    }
    const targets = new SnapTargets(rects);
    const moving = { x: random() * scale, y: random() * scale, w: random() * 40, h: random() * 40 };
    const pick = rects[Math.floor(random() * rects.length)] ?? rects[0];
    // Aim the drag at a target's left edge, a little off, so a snap is likely.
    const dx = (pick?.x ?? 0) - moving.x + (random() - 0.5) * 4;
    const dy = (pick?.y ?? 0) - moving.y + (random() - 0.5) * 4;
    const result = snapMove(targets, moving, dx, dy, 3);
    if (result.dx !== dx) assert(result.guides.some((guide) => guide.axis === "x"), `${round}`);
    if (result.dy !== dy) assert(result.guides.some((guide) => guide.axis === "y"), `${round}`);
  }
});

Deno.test("snapping: random resizes stay finite, at least 1, and move only dragged edges", () => {
  const random = seededRandom(23);
  const sides = ["left", "right", "top", "bottom"] as const;
  const targets = new SnapTargets(
    Array.from({ length: 40 }, () => ({ x: random() * 300, y: random() * 300, w: 20, h: 20 })),
  );
  for (let round = 0; round < 500; round++) {
    const rect = {
      x: random() * 300,
      y: random() * 300,
      w: (random() - 0.2) * 60,
      h: (random() - 0.2) * 60,
    };
    const edges = dragging(...sides.filter(() => random() < 0.5));
    const result = snapResize(targets, rect, edges, 1 + random() * 5).rect;
    assert(Number.isFinite(result.x) && Number.isFinite(result.y), `${round}`);
    assert(result.w >= 1 && result.h >= 1, `${round}`);
    // An axis with no dragged edge and a size of at least 1 does not move at all.
    if (!edges.left && !edges.right && Math.abs(rect.w) >= 1) {
      assertEquals([result.x, result.w], [Math.min(rect.x, rect.x + rect.w), Math.abs(rect.w)]);
    }
    if (!edges.top && !edges.bottom && Math.abs(rect.h) >= 1) {
      assertEquals([result.y, result.h], [Math.min(rect.y, rect.y + rect.h), Math.abs(rect.h)]);
    }
  }
});

Deno.test("snapping: 1,000 moves over 10,000 blocks stay well under a frame", () => {
  const random = seededRandom(42);
  const rects: Rect[] = [];
  for (let i = 0; i < 10_000; i++) {
    rects.push({
      x: random() * 100_000,
      y: random() * 100_000,
      w: 50 + random() * 300,
      h: 50 + random() * 300,
    });
  }
  const targets = new SnapTargets(rects);
  assertEquals(targets.size, 10_000);
  const moving = { x: 0, y: 0, w: 200, h: 120 };
  let guides = 0;
  const start = performance.now();
  for (let i = 0; i < 1_000; i++) {
    const result = snapMove(targets, moving, random() * 100_000, random() * 100_000, 6);
    guides += result.guides.length;
  }
  const elapsed = performance.now() - start;
  // 0.1 ms per query on average, a generous bound for a handful of binary searches.
  assertFasterThan(elapsed, 100, `1,000 moves took ${elapsed.toFixed(1)} ms`);
  assert(guides >= 0);
});

Deno.test("snapping: building targets for 100,000 blocks is quick", () => {
  const rects: Rect[] = [];
  for (let i = 0; i < 100_000; i++) rects.push({ x: i * 7, y: (i * 13) % 5_000, w: 40, h: 30 });
  const start = performance.now();
  const targets = new SnapTargets(rects);
  const elapsed = performance.now() - start;
  assertEquals(targets.size, 100_000);
  assertFasterThan(elapsed, 2_000, `building took ${elapsed.toFixed(1)} ms`);
  assertEquals(targets.nearest("x", 701, 6), 700);
});
