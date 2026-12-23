import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import type { Rect } from "../src/camera.ts";
import {
  boundsOf,
  cursorFor,
  type Handle,
  HANDLE_REACH,
  HANDLE_SIZE,
  handleAt,
  handlePoints,
  HANDLES,
  marqueeHits,
  marqueeRect,
  type ResizeOptions,
  resizeRect,
  scaleRects,
  shownHandles,
} from "../src/selectionGeometry.ts";

/**
 * A resize with no modifier keys and no size limit.
 */
const FREE: ResizeOptions = { keepRatio: false, fromCenter: false, minWidth: 0, minHeight: 0 };

/**
 * Whether every number of a rectangle and its far edges are finite and its size is not
 * negative.
 */
function isFiniteRect(rect: Rect): boolean {
  const numbers = [rect.x, rect.y, rect.w, rect.h, rect.x + rect.w, rect.y + rect.h];
  return numbers.every(Number.isFinite) && rect.w >= 0 && rect.h >= 0;
}

/**
 * Every combination of the two modifier keys, with no size limit.
 */
const EVERY_MODIFIER: readonly ResizeOptions[] = [false, true].flatMap((keepRatio) =>
  [false, true].map((fromCenter) => ({ keepRatio, fromCenter, minWidth: 0, minHeight: 0 }))
);

Deno.test("selection geometry: handles are drawn at 8 pixels and grabbed within 7", () => {
  assertEquals(HANDLE_SIZE, 8);
  assertEquals(HANDLE_REACH, 7);
  assertEquals([...HANDLES], ["nw", "n", "ne", "e", "se", "s", "sw", "w"]);
});

Deno.test("selection geometry: the box holds every selected block", () => {
  assertEquals(
    boundsOf([{ x: 0, y: 0, w: 10, h: 10 }, { x: -5, y: 20, w: 5, h: 5 }]),
    { x: -5, y: 0, w: 15, h: 25 },
  );
  assertEquals(boundsOf([{ x: 3, y: 4, w: 0, h: 0 }]), { x: 3, y: 4, w: 0, h: 0 });
  assertEquals(boundsOf([]), undefined);
});

Deno.test("selection geometry: the box ignores rectangles it cannot measure", () => {
  const good = { x: 1, y: 2, w: 3, h: 4 };
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value)) continue;
    const bad = [{ x: value, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: value, h: 1 }];
    assertEquals(boundsOf([...bad, good]), good, String(value));
  }
  assertEquals(boundsOf([{ x: 0, y: 0, w: -1, h: 5 }, good]), good);
  assertEquals(boundsOf([{ x: Number.NaN, y: 0, w: 1, h: 1 }]), undefined);
  // Entries that are not rectangles go around the types, as a stored board's could.
  const hostile = [null, undefined, 7, "rect", {}];
  assertEquals(Reflect.apply(boundsOf, undefined, [[...hostile, good]]), good);
  // A union too wide to measure is refused rather than reported as infinite.
  const far = Number.MAX_VALUE / 2;
  assertEquals(
    boundsOf([{ x: -far * 1.9, y: 0, w: 1, h: 1 }, { x: far * 1.9, y: 0, w: 1, h: 1 }]),
    undefined,
  );
});

Deno.test("selection geometry: the box of 100,000 blocks fits on the stack", () => {
  const rects = Array.from({ length: 100_000 }, (_, i) => ({ x: i, y: -i, w: 10, h: 10 }));
  assertEquals(boundsOf(rects), { x: 0, y: -99_999, w: 100_009, h: 100_009 });
});

Deno.test("selection geometry: handles sit on the corners and edge midpoints", () => {
  const points = handlePoints({ x: 10, y: 20, w: 100, h: 50 });
  assertEquals(points.map((point) => point.handle), [...HANDLES]);
  assertEquals(points[0], { handle: "nw", x: 10, y: 20 });
  assertEquals(points[1], { handle: "n", x: 60, y: 20 });
  assertEquals(points[3], { handle: "e", x: 110, y: 45 });
  assertEquals(points[4], { handle: "se", x: 110, y: 70 });
  assertEquals(points[7], { handle: "w", x: 10, y: 45 });
  assertEquals(handlePoints({ x: 5, y: 5, w: 0, h: 0 }).length, 8);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assertEquals(handlePoints({ x: 0, y: 0, w: value, h: 10 }), [], String(value));
  }
});

Deno.test("selection geometry: corners are grabbed within reach and win over edges", () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };
  assertEquals(handleAt(bounds, { x: 0, y: 0 }, 1), "nw");
  assertEquals(handleAt(bounds, { x: 206, y: -6 }, 1), "ne");
  assertEquals(handleAt(bounds, { x: 207, y: 107 }, 1), "se");
  assertEquals(handleAt(bounds, { x: 208, y: 100 }, 1), undefined);
  assertEquals(handleAt(bounds, { x: -3, y: 97 }, 1), "sw");
  // Within reach of the top edge and the left edge at once: the corner takes it.
  assertEquals(handleAt(bounds, { x: 5, y: 5 }, 1), "nw");
});

Deno.test("selection geometry: an edge is grabbed anywhere along its side", () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };
  assertEquals(handleAt(bounds, { x: 30, y: -7 }, 1), "n");
  assertEquals(handleAt(bounds, { x: 170, y: 3 }, 1), "n");
  assertEquals(handleAt(bounds, { x: 195, y: 20 }, 1), "e");
  assertEquals(handleAt(bounds, { x: 40, y: 104 }, 1), "s");
  assertEquals(handleAt(bounds, { x: -2, y: 80 }, 1), "w");
  assertEquals(handleAt(bounds, { x: 100, y: 50 }, 1), undefined);
  assertEquals(handleAt(bounds, { x: 100, y: -8 }, 1), undefined);
  // Edges can be switched off, and only an explicit false does that.
  assertEquals(handleAt(bounds, { x: 30, y: -7 }, 1, { edges: false }), undefined);
  assertEquals(handleAt(bounds, { x: 0, y: 0 }, 1, { edges: false }), "nw");
  assertEquals(handleAt(bounds, { x: 30, y: -7 }, 1, { edges: true }), "n");
  assertEquals(handleAt(bounds, { x: 30, y: -7 }, 1, {}), "n");
});

Deno.test("selection geometry: reach is measured in screen pixels at any zoom", () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };
  // At zoom 2, 7 screen pixels are 3.5 board units.
  assertEquals(handleAt(bounds, { x: 203.5, y: 103.5 }, 2), "se");
  assertEquals(handleAt(bounds, { x: 204, y: 104 }, 2), undefined);
  // At zoom 0.5, 7 screen pixels are 14 board units.
  assertEquals(handleAt(bounds, { x: 214, y: 114 }, 0.5), "se");
});

Deno.test("selection geometry: a tiny box offers only its bottom right corner", () => {
  // 23 screen pixels wide is under 3 * HANDLE_SIZE.
  const narrow = { x: 0, y: 0, w: 23, h: 200 };
  assertEquals(handleAt(narrow, { x: 23, y: 200 }, 1), "se");
  assertEquals(handleAt(narrow, { x: 0, y: 0 }, 1), undefined);
  assertEquals(handleAt(narrow, { x: 23, y: 100 }, 1), undefined);
  // The same box at zoom 2 is 46 pixels wide, so every handle is back.
  assertEquals(handleAt(narrow, { x: 0, y: 0 }, 2), "nw");
  // Exactly 24 pixels is not tiny.
  assertEquals(handleAt({ x: 0, y: 0, w: 24, h: 24 }, { x: 0, y: 0 }, 1), "nw");
  // A box of no size is under 16 pixels, so it offers nothing to resize.
  assertEquals(handleAt({ x: 0, y: 0, w: 0, h: 0 }, { x: 1, y: 1 }, 1), undefined);
});

Deno.test("selection geometry: a press inside a small box is the block's, not its corner's", () => {
  // A 220 by 200 sticky at 10% is 22 by 20 pixels: its middle and the inside of its corner press
  // the block (a double click edits it); just outside the corner takes the handle.
  const sticky = { x: 0, y: 0, w: 220, h: 200 };
  assertEquals(handleAt(sticky, { x: 110, y: 100 }, 0.1), undefined);
  assertEquals(handleAt(sticky, { x: 219, y: 199 }, 0.1), undefined);
  assertEquals(handleAt(sticky, { x: 220, y: 200 }, 0.1), "se");
  assertEquals(handleAt(sticky, { x: 260, y: 240 }, 0.1), "se");
  assertEquals(handleAt(sticky, { x: 219, y: 230 }, 0.1), "se", "below the box, within reach");
  assertEquals(handleAt(sticky, { x: -1, y: -1 }, 0.1), undefined);
});

Deno.test("selection geometry: a box under 16 pixels on screen has no handle, only a move", () => {
  // The same sticky at 5% is 11 by 10 pixels, and a 40 unit block at 30% is 12: no handle shows
  // or is taken, inside, on the corner or just outside it.
  const sticky = { x: 0, y: 0, w: 220, h: 200 };
  for (const point of [{ x: 110, y: 100 }, { x: 220, y: 200 }, { x: 260, y: 240 }]) {
    assertEquals(handleAt(sticky, point, 0.05), undefined, JSON.stringify(point));
  }
  assertEquals(shownHandles(sticky, 0.05).size, 0);
  const small = { x: 0, y: 0, w: 40, h: 40 };
  assertEquals(shownHandles(small, 0.3).size, 0);
  assertEquals(handleAt(small, { x: 40, y: 40 }, 0.3), undefined);
});

Deno.test("selection geometry: the handles shown follow the box's size on screen", () => {
  const shown = (w: number, h: number, zoom = 1) =>
    [...shownHandles({ x: 0, y: 0, w, h }, zoom)].sort();
  assertEquals(shown(15, 100), []);
  assertEquals(shown(100, 15.9), []);
  assertEquals(shown(16, 16), ["se"]);
  assertEquals(shown(23, 200), ["se"]);
  assertEquals(shown(24, 24), ["ne", "nw", "se", "sw"]);
  assertEquals(shown(39, 39), ["ne", "nw", "se", "sw"]);
  // From 40 pixels along a side, that side's middle handle shows.
  assertEquals(shown(40, 39), ["n", "ne", "nw", "s", "se", "sw"]);
  assertEquals(shown(39, 40), ["e", "ne", "nw", "se", "sw", "w"]);
  assertEquals(shown(40, 40), [...HANDLES].sort());
  // The zoom counts: 20 units at 2x are 40 pixels.
  assertEquals(shown(20, 20, 2), [...HANDLES].sort());
});

Deno.test("selection geometry: a side too short for its middle handle is not taken by it", () => {
  // 30 pixels wide and 200 down: the left and right sides offer theirs, the top and bottom not.
  const narrow = { x: 0, y: 0, w: 30, h: 200 };
  assertEquals(handleAt(narrow, { x: 15, y: -5 }, 1), undefined);
  assertEquals(handleAt(narrow, { x: 15, y: 205 }, 1), undefined);
  assertEquals(handleAt(narrow, { x: -3, y: 100 }, 1), "w");
  assertEquals(handleAt(narrow, { x: 33, y: 100 }, 1), "e");
  assertEquals(handleAt(narrow, { x: 30, y: 200 }, 1), "se");
});

Deno.test("selection geometry: a box or zoom that cannot be measured shows no handle", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of NUMERIC_EDGES) {
      const handles = shownHandles({ x: 0, y: 0, w: value, h: value }, 1);
      assert(handles.size === 0 || Number.isFinite(value), String(value));
      assertEquals(
        shownHandles({ x: 0, y: 0, w: 100, h: 100 }, value).size === 0,
        !(
          Number.isFinite(value) && value > 0 && 100 * value >= 16
        ),
        `zoom ${value}`,
      );
    }
    for (const value of [null, undefined, "box", {}, { x: 0, y: 0, w: -1, h: 10 }]) {
      assertEquals(shownHandles(value, 1).size, 0);
    }
  });
});

Deno.test("selection geometry: no handle is found for input it cannot measure", () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };
  for (const zoom of [...NUMERIC_EDGES, -2]) {
    const handle = handleAt(bounds, { x: 0, y: 0 }, zoom);
    if (!(Number.isFinite(zoom) && zoom > 0)) assertEquals(handle, undefined, String(zoom));
    else assert(handle === undefined || HANDLES.includes(handle), String(zoom));
  }
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(handleAt(bounds, { x: value, y: 0 }, 1), undefined);
    assertEquals(handleAt({ x: 0, y: 0, w: value, h: 10 }, { x: 0, y: 0 }, 1), undefined);
  }
  assertEquals(handleAt({ x: 0, y: 0, w: -50, h: 100 }, { x: 0, y: 0 }, 1), undefined);
  assertEquals(Reflect.apply(handleAt, undefined, [bounds, null, 1]), undefined);
});

Deno.test("selection geometry: each handle shows its resize cursor", () => {
  const expected: [Handle, string][] = [
    ["nw", "nwse-resize"],
    ["se", "nwse-resize"],
    ["ne", "nesw-resize"],
    ["sw", "nesw-resize"],
    ["n", "ns-resize"],
    ["s", "ns-resize"],
    ["e", "ew-resize"],
    ["w", "ew-resize"],
  ];
  assertEquals(expected.length, HANDLES.length);
  for (const [handle, cursor] of expected) assertEquals(cursorFor(handle), cursor);
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "NW", "nw "]) {
    assertEquals(Reflect.apply(cursorFor, undefined, [word]), "default", word);
  }
});

Deno.test("selection geometry: dragging a handle moves only its sides", () => {
  const origin = { x: 0, y: 0, w: 100, h: 50 };
  assertEquals(resizeRect(origin, "se", 20, 10, FREE), { x: 0, y: 0, w: 120, h: 60 });
  assertEquals(resizeRect(origin, "nw", 20, 10, FREE), { x: 20, y: 10, w: 80, h: 40 });
  assertEquals(resizeRect(origin, "ne", 20, -10, FREE), { x: 0, y: -10, w: 120, h: 60 });
  assertEquals(resizeRect(origin, "sw", -20, 10, FREE), { x: -20, y: 0, w: 120, h: 60 });
  // An edge ignores the travel along its own side.
  assertEquals(resizeRect(origin, "e", 30, 999, FREE), { x: 0, y: 0, w: 130, h: 50 });
  assertEquals(resizeRect(origin, "n", 999, -5, FREE), { x: 0, y: -5, w: 100, h: 55 });
  assertEquals(resizeRect(origin, "s", 0, 0, FREE), origin);
  assertEquals(resizeRect(origin, "w", 10, 0, FREE), { x: 10, y: 0, w: 90, h: 50 });
});

Deno.test("selection geometry: dragging past the opposite side stops at the minimum", () => {
  const origin = { x: 0, y: 0, w: 100, h: 50 };
  const limited = { ...FREE, minWidth: 20, minHeight: 10 };
  assertEquals(resizeRect(origin, "e", -500, 0, limited), { x: 0, y: 0, w: 20, h: 50 });
  assertEquals(resizeRect(origin, "w", 500, 0, limited), { x: 80, y: 0, w: 20, h: 50 });
  assertEquals(resizeRect(origin, "nw", 500, 500, limited), { x: 80, y: 40, w: 20, h: 10 });
  // With no minimum the box closes to nothing and never flips.
  assertEquals(resizeRect(origin, "se", -500, -500, FREE), { x: 0, y: 0, w: 0, h: 0 });
  // A limit larger than the box makes any drag land on the limit.
  const big = { ...FREE, minWidth: 300, minHeight: 300 };
  assertEquals(resizeRect(origin, "se", 1, 1, big), { x: 0, y: 0, w: 300, h: 300 });
});

Deno.test("selection geometry: keeping the ratio follows the axis that changed more", () => {
  const origin = { x: 0, y: 0, w: 100, h: 50 };
  const ratio = { ...FREE, keepRatio: true };
  assertEquals(resizeRect(origin, "se", 100, 0, ratio), { x: 0, y: 0, w: 200, h: 100 });
  assertEquals(resizeRect(origin, "se", 10, 50, ratio), { x: 0, y: 0, w: 200, h: 100 });
  assertEquals(resizeRect(origin, "nw", 50, 0, ratio), { x: 50, y: 25, w: 50, h: 25 });
  // An edge scales the other axis about the center.
  assertEquals(resizeRect(origin, "e", 100, 0, ratio), { x: 0, y: -25, w: 200, h: 100 });
  assertEquals(resizeRect(origin, "n", 0, -50, ratio), { x: -50, y: -50, w: 200, h: 100 });
  // The minimum holds on both axes and keeps the ratio.
  const limited = { ...ratio, minWidth: 10, minHeight: 20 };
  assertEquals(resizeRect(origin, "se", -500, -500, limited), { x: 0, y: 0, w: 40, h: 20 });
});

Deno.test("selection geometry: resizing from the center moves both sides", () => {
  const origin = { x: 0, y: 0, w: 100, h: 50 };
  const centered = { ...FREE, fromCenter: true };
  assertEquals(resizeRect(origin, "e", 10, 0, centered), { x: -10, y: 0, w: 120, h: 50 });
  assertEquals(resizeRect(origin, "nw", 10, 10, centered), { x: 10, y: 10, w: 80, h: 30 });
  assertEquals(resizeRect(origin, "se", -100, -100, centered), { x: 50, y: 25, w: 0, h: 0 });
  const both = { ...centered, keepRatio: true };
  const result = resizeRect(origin, "se", 50, 0, both);
  assertEquals(result, { x: -50, y: -25, w: 200, h: 100 });
  assertAlmostEquals(result.x + result.w / 2, 50, 1e-9);
});

Deno.test("selection geometry: a box with no height resizes freely when asked to keep ratio", () => {
  const line = { x: 0, y: 0, w: 100, h: 0 };
  const ratio = { ...FREE, keepRatio: true };
  assertEquals(resizeRect(line, "se", 10, 10, ratio), { x: 0, y: 0, w: 110, h: 10 });
});

Deno.test("selection geometry: a resize refuses what it cannot measure", () => {
  const origin = { x: 0, y: 0, w: 100, h: 50 };
  for (const value of NUMERIC_EDGES) {
    for (const handle of HANDLES) {
      const moved = resizeRect(origin, handle, value, value, FREE);
      assert(isFiniteRect(moved), `${handle} ${value}`);
      const limited = resizeRect(origin, handle, 5, 5, {
        ...FREE,
        minWidth: value,
        minHeight: value,
      });
      assert(isFiniteRect(limited), `${handle} minimum ${value}`);
    }
  }
  assertEquals(resizeRect(origin, "se", Number.NaN, 10, FREE), { x: 0, y: 0, w: 100, h: 60 });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Reflect.apply(resizeRect, undefined, [origin, word, 5, 5, FREE]), origin);
  }
  const broken = { x: Number.NaN, y: 0, w: 100, h: 50 };
  assertEquals(resizeRect(broken, "se", 5, 5, FREE), broken);
  const negative = { x: 0, y: 0, w: -10, h: 50 };
  assertEquals(resizeRect(negative, "se", 5, 5, FREE), negative);
  // A travel that would overflow leaves the box as it was.
  const huge = { x: 0, y: 0, w: Number.MAX_VALUE, h: 1 };
  assertEquals(resizeRect(huge, "e", Number.MAX_VALUE, 0, { ...FREE, fromCenter: true }), huge);
  const unbounded = Reflect.apply(resizeRect, undefined, [origin, "se", 5, 5, undefined]);
  assertEquals(unbounded, { x: 0, y: 0, w: 105, h: 55 });
});

Deno.test("selection geometry: a selection scales its blocks with the box", () => {
  const from = { x: 0, y: 0, w: 200, h: 100 };
  const to = { x: 100, y: 100, w: 400, h: 50 };
  const rects = new Map<string, Rect>([
    ["left", { x: 0, y: 0, w: 100, h: 100 }],
    ["right", { x: 100, y: 50, w: 100, h: 50 }],
  ]);
  const scaled = scaleRects(from, to, rects, { w: 1, h: 1 });
  assertEquals(scaled.get("left"), { x: 100, y: 100, w: 200, h: 50 });
  assertEquals(scaled.get("right"), { x: 300, y: 125, w: 200, h: 25 });
  // The input is left as it was.
  assertEquals(rects.get("left"), { x: 0, y: 0, w: 100, h: 100 });
});

Deno.test("selection geometry: scaled blocks land on whole units and keep touching", () => {
  const from = { x: 0, y: 0, w: 30, h: 30 };
  const to = { x: 0, y: 0, w: 10, h: 10 };
  const rects = new Map<string, Rect>([
    ["first", { x: 0, y: 0, w: 10, h: 30 }],
    ["second", { x: 10, y: 0, w: 10, h: 30 }],
    ["third", { x: 20, y: 0, w: 10, h: 30 }],
  ]);
  const scaled = scaleRects(from, to, rects, { w: 0, h: 0 });
  for (const rect of scaled.values()) {
    for (const value of [rect.x, rect.y, rect.w, rect.h]) assert(Number.isInteger(value));
  }
  const first = present(scaled.get("first"));
  const second = present(scaled.get("second"));
  const third = present(scaled.get("third"));
  assertEquals(first.x + first.w, second.x);
  assertEquals(second.x + second.w, third.x);
  // Shrinking to nothing stops at the minimum.
  const tiny = scaleRects(from, { x: 0, y: 0, w: 0, h: 0 }, rects, { w: 8, h: 6 });
  assertEquals(tiny.get("second"), { x: 0, y: 0, w: 8, h: 6 });
});

Deno.test("selection geometry: a box with no width moves its blocks without scaling them", () => {
  const from = { x: 10, y: 0, w: 0, h: 100 };
  const to = { x: 30, y: 0, w: 50, h: 200 };
  const rects = new Map<string, Rect>([["line", { x: 10, y: 50, w: 0, h: 50 }]]);
  assertEquals(scaleRects(from, to, rects, { w: 0, h: 0 }).get("line"), {
    x: 30,
    y: 100,
    w: 0,
    h: 100,
  });
});

Deno.test("selection geometry: scaling refuses what it cannot measure", async () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const good = { x: 10, y: 10, w: 10, h: 10 };
  for (const value of NUMERIC_EDGES) {
    const broken = { x: 0, y: 0, w: value, h: 100 };
    const rects = new Map<string, Rect>([["good", good], ["bad", { ...good, x: value }]]);
    for (
      const result of [
        scaleRects(box, broken, rects, { w: 1, h: 1 }),
        scaleRects(broken, box, rects, { w: value, h: value }),
      ]
    ) {
      for (const rect of result.values()) assert(isFiniteRect(rect), String(value));
    }
    const kept = scaleRects(box, box, rects, { w: value, h: value });
    assert(kept.has("good"), String(value));
  }
  assertEquals(
    scaleRects({ ...box, w: -1 }, box, new Map([["good", good]]), { w: 1, h: 1 }).size,
    0,
  );
  // A scale that overflows leaves those blocks out instead of moving them to infinity.
  const overflow = scaleRects(
    { x: 0, y: 0, w: Number.MIN_VALUE, h: 1 },
    { x: 0, y: 0, w: Number.MAX_VALUE, h: 1 },
    new Map([["good", good]]),
    { w: 1, h: 1 },
  );
  assertEquals(overflow.size, 0);
  // Ids shaped like prototype names are ordinary keys.
  await expectPrototypeUntouched(() => {
    const rects = new Map<string, Rect>(PROTOTYPE_WORDS.map((word) => [word, good]));
    const scaled = scaleRects(box, { x: 0, y: 0, w: 200, h: 200 }, rects, { w: 1, h: 1 });
    assertEquals([...scaled.keys()], [...PROTOTYPE_WORDS]);
    assertEquals(scaled.get("__proto__"), { x: 20, y: 20, w: 20, h: 20 });
  });
  const scaled = Reflect.apply(scaleRects, undefined, [
    box,
    box,
    new Map([["good", good]]),
    undefined,
  ]);
  assertEquals(scaled.get("good"), good);
});

Deno.test("selection geometry: a marquee is the same whichever way it is drawn", () => {
  const expected = { x: 10, y: 20, w: 30, h: 40 };
  assertEquals(marqueeRect({ x: 10, y: 20 }, { x: 40, y: 60 }), expected);
  assertEquals(marqueeRect({ x: 40, y: 60 }, { x: 10, y: 20 }), expected);
  assertEquals(marqueeRect({ x: 40, y: 20 }, { x: 10, y: 60 }), expected);
  assertEquals(marqueeRect({ x: 10, y: 60 }, { x: 40, y: 20 }), expected);
  assertEquals(marqueeRect({ x: 5, y: 5 }, { x: 5, y: 5 }), { x: 5, y: 5, w: 0, h: 0 });
});

Deno.test("selection geometry: a marquee is always finite", () => {
  for (const value of NUMERIC_EDGES) {
    const rect = marqueeRect({ x: value, y: 0 }, { x: 10, y: value });
    assert(isFiniteRect(rect), String(value));
  }
  assertEquals(marqueeRect({ x: Number.NaN, y: 3 }, { x: 10, y: 8 }), { x: 10, y: 3, w: 0, h: 5 });
  assertEquals(marqueeRect({ x: 4, y: 3 }, { x: Number.POSITIVE_INFINITY, y: 8 }), {
    x: 4,
    y: 3,
    w: 0,
    h: 5,
  });
  assertEquals(
    marqueeRect({ x: Number.NaN, y: Number.NaN }, { x: Number.NaN, y: Number.NaN }),
    { x: 0, y: 0, w: 0, h: 0 },
  );
});

Deno.test("selection geometry: a marquee selects cards it touches and frames it holds", () => {
  const marquee = { x: 0, y: 0, w: 100, h: 100 };
  const candidates = [
    { id: "inside", rect: { x: 10, y: 10, w: 20, h: 20 }, rule: "touch" as const },
    { id: "touching", rect: { x: 100, y: 50, w: 50, h: 50 }, rule: "touch" as const },
    { id: "outside", rect: { x: 101, y: 0, w: 5, h: 5 }, rule: "touch" as const },
    { id: "held frame", rect: { x: 0, y: 0, w: 100, h: 100 }, rule: "contain" as const },
    { id: "crossed frame", rect: { x: 50, y: 50, w: 100, h: 100 }, rule: "contain" as const },
  ];
  assertEquals(marqueeHits(marquee, candidates), ["inside", "touching", "held frame"]);
});

Deno.test("selection geometry: a marquee drawn inside a frame never selects the frame", () => {
  const candidates = [
    { id: "frame", rect: { x: 0, y: 0, w: 1_000, h: 1_000 }, rule: "contain" as const },
    { id: "card", rect: { x: 100, y: 100, w: 50, h: 50 }, rule: "touch" as const },
  ];
  assertEquals(marqueeHits(marqueeRect({ x: 50, y: 50 }, { x: 200, y: 200 }), candidates), [
    "card",
  ]);
});

Deno.test("selection geometry: marquee hits keep candidate order with no duplicates", () => {
  const rect = { x: 0, y: 0, w: 10, h: 10 };
  const candidates = [
    { id: "b", rect, rule: "touch" as const },
    { id: "a", rect, rule: "touch" as const },
    { id: "b", rect, rule: "touch" as const },
  ];
  assertEquals(marqueeHits({ x: 0, y: 0, w: 5, h: 5 }, candidates), ["b", "a"]);
  // Any iterable works, a generator included.
  function* generate() {
    yield* candidates;
  }
  assertEquals(marqueeHits({ x: 0, y: 0, w: 5, h: 5 }, generate()), ["b", "a"]);
  assertEquals(marqueeHits({ x: 0, y: 0, w: 5, h: 5 }, []), []);
});

Deno.test("selection geometry: a marquee refuses what it cannot measure", async () => {
  const rect = { x: 0, y: 0, w: 10, h: 10 };
  const card = { id: "card", rect, rule: "touch" as const };
  // A click without a drag selects nothing.
  assertEquals(marqueeHits({ x: 5, y: 5, w: 0, h: 0 }, [card]), []);
  // A drag along one axis still selects what it crosses.
  assertEquals(marqueeHits({ x: 0, y: 5, w: 20, h: 0 }, [card]), ["card"]);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assertEquals(marqueeHits({ x: 0, y: 0, w: value, h: 5 }, [card]), [], String(value));
    const broken = {
      id: "broken",
      rect: { ...rect, x: value === -1 ? 0 : value, w: value },
      rule: "touch" as const,
    };
    assertEquals(marqueeHits({ x: 0, y: 0, w: 5, h: 5 }, [broken, card]), ["card"]);
  }
  const hostile = [
    null,
    7,
    { id: 42, rect, rule: "touch" },
    { id: "shape", rect, rule: "shape" },
    { id: "no rect", rule: "touch" },
    card,
  ];
  assertEquals(Reflect.apply(marqueeHits, undefined, [{ x: 0, y: 0, w: 5, h: 5 }, hostile]), [
    "card",
  ]);
  await expectPrototypeUntouched(() => {
    const named = [...PROTOTYPE_WORDS, ...TEXT_EDGES].map((id) => ({
      id,
      rect,
      rule: "touch" as const,
    }));
    assertEquals(marqueeHits({ x: 0, y: 0, w: 5, h: 5 }, named), [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
    ]);
  });
});

Deno.test("selection geometry: a marquee over 10,000 blocks runs within a frame", () => {
  const candidates = Array.from({ length: 10_000 }, (_, i) => ({
    id: `block ${i}`,
    rect: { x: (i % 100) * 120, y: Math.floor(i / 100) * 120, w: 100, h: 100 },
    rule: i % 50 === 0 ? "contain" as const : "touch" as const,
  }));
  const marquee = { x: 500, y: 500, w: 3_000, h: 3_000 };
  // Warm up so the measurement is of compiled code.
  const expected = marqueeHits(marquee, candidates);
  assert(expected.length > 0);

  const runs = 50;
  const start = performance.now();
  for (let i = 0; i < runs; i++) {
    assertEquals(marqueeHits(marquee, candidates).length, expected.length);
  }
  const average = (performance.now() - start) / runs;
  // One 60 Hz frame is 16 ms; the marquee may take at most that, a generous bound.
  assertFasterThan(average, 16, `a marquee over 10,000 blocks took ${average.toFixed(2)} ms`);
});

Deno.test("selection geometry: a list that cannot be walked is refused, not thrown on", () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const hostile = [...VALUE_EDGES, "text", 7];
  for (let i = 0; i < hostile.length; i++) {
    // A label by position, since some of these values cannot be turned into text.
    const label = `hostile value ${i}`;
    const value = hostile[i];
    assertEquals(Reflect.apply(boundsOf, undefined, [value]), undefined, label);
    assertEquals(Reflect.apply(marqueeHits, undefined, [box, value]), [], label);
    const scaled = Reflect.apply(scaleRects, undefined, [box, box, value, { w: 1, h: 1 }]);
    assertEquals(scaled.size, 0, label);
  }
});

Deno.test("selection geometry: scaling skips entries that are not id and rectangle pairs", () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const good = { x: 10, y: 10, w: 10, h: 10 };
  // An array of rectangles is not a map of them.
  const list = [good, good];
  assertEquals(Reflect.apply(scaleRects, undefined, [box, box, list, { w: 1, h: 1 }]).size, 0);
  const mixed = new Map<unknown, unknown>([
    [42, good],
    [Symbol("id"), good],
    [null, good],
    ["kept", good],
  ]);
  const kept: Map<string, Rect> = Reflect.apply(scaleRects, undefined, [box, box, mixed, {
    w: 1,
    h: 1,
  }]);
  assertEquals([...kept.keys()], ["kept"]);
});

Deno.test("selection geometry: a fractional minimum is raised to a whole unit", () => {
  const from = { x: 0, y: 0, w: 10, h: 10 };
  const to = { x: 0, y: 0, w: 1, h: 1 };
  const rects = new Map<string, Rect>([["block", { x: 0, y: 0, w: 10, h: 10 }]]);
  assertEquals(scaleRects(from, to, rects, { w: 7.5, h: 2.2 }).get("block"), {
    x: 0,
    y: 0,
    w: 8,
    h: 3,
  });
});

Deno.test("selection geometry: scaling a box onto itself leaves whole blocks as they were", () => {
  const box = { x: -40, y: 30, w: 300, h: 200 };
  const rects = new Map<string, Rect>([
    ["first", { x: -40, y: 30, w: 100, h: 50 }],
    ["second", { x: 100, y: 120, w: 160, h: 110 }],
  ]);
  assertEquals(scaleRects(box, box, rects, { w: 1, h: 1 }), rects);
});

Deno.test("selection geometry: a marquee across the whole number line stays finite", () => {
  const most = Number.MAX_VALUE;
  const marquee = marqueeRect({ x: -most, y: -most }, { x: most, y: most });
  assert(isFiniteRect(marquee));
  const card = { id: "card", rect: { x: 0, y: 0, w: 10, h: 10 }, rule: "touch" as const };
  assertEquals(marqueeHits(marquee, [card]), ["card"]);
  for (const value of NUMERIC_EDGES) {
    for (const other of NUMERIC_EDGES) {
      const rect = marqueeRect({ x: value, y: other }, { x: -other, y: -value });
      assert(isFiniteRect(rect), `${value} ${other}`);
    }
  }
});

Deno.test("selection geometry: a zoom too small to measure the reach finds nothing", () => {
  const bounds = { x: 0, y: 0, w: 100, h: 100 };
  assertEquals(handleAt(bounds, { x: 1e300, y: 1e300 }, Number.MIN_VALUE), undefined);
  assertEquals(handleAt(bounds, { x: 100, y: 100 }, Number.MAX_VALUE), "se");
});

Deno.test("selection geometry: keeping the ratio lands exactly on the pointer and the minimum", () => {
  // Without exact sides, 3 * (3.1 / 3) is 3.1000000000000005, and a minimum of 0.7 on a
  // box 3 wide could come out a rounding error below 0.7.
  const keep = { ...FREE, keepRatio: true };
  assertEquals(resizeRect({ x: 0, y: 0, w: 3, h: 7 }, "se", 0.1, 0, keep).w, 3.1);
  for (let w = 1; w < 40; w += 0.7) {
    for (let h = 1; h < 40; h += 1.3) {
      for (const minimum of [0.1, 0.3, 0.7, 1.1, 2.9]) {
        const limits = { ...keep, minWidth: minimum, minHeight: minimum };
        const shrunk = resizeRect({ x: 0, y: 0, w, h }, "nw", 1_000, 1_000, limits);
        assert(shrunk.w >= minimum && shrunk.h >= minimum, `${w} ${h} ${minimum}`);
        const grown = resizeRect({ x: 0, y: 0, w, h }, "e", minimum * 13, 0, keep);
        assertEquals(grown.w, w + minimum * 13, `${w} ${h} ${minimum}`);
      }
    }
  }
});

Deno.test("selection geometry: a drag that returns to its start gives back the box", () => {
  // The pointer coming back to where the drag began, as undo mid-drag does, is no change.
  const origins = [{ x: 0.1, y: 0.2, w: 3.3, h: 7.7 }, { x: -50, y: 20, w: 100, h: 0 }];
  for (const origin of origins) {
    for (const options of EVERY_MODIFIER) {
      for (const handle of HANDLES) {
        assertEquals(resizeRect(origin, handle, 0, 0, options), origin, handle);
      }
    }
  }
});

Deno.test("handleAt: a finger's reach takes a corner and a side further out, not further in", () => {
  const box = { x: 0, y: 0, w: 200, h: 200 };
  // 20 pixels out from the corner: past a mouse's reach, within a finger's.
  assertEquals(handleAt(box, { x: 220, y: 220 }, 1), undefined);
  assertEquals(handleAt(box, { x: 220, y: 220 }, 1, { reach: 24 }), "se");
  // At half zoom the reach is in screen pixels: 24 pixels are 48 board units.
  assertEquals(handleAt(box, { x: 240, y: 240 }, 0.5, { reach: 24 }), "se");
  // A side reaches 24 out, but only a mouse's 7 into the box, so the inside stays the block's.
  assertEquals(handleAt(box, { x: 220, y: 100 }, 1, { reach: 24 }), "e");
  assertEquals(handleAt(box, { x: 180, y: 100 }, 1, { reach: 24 }), undefined);
  assertEquals(handleAt(box, { x: 195, y: 100 }, 1, { reach: 24 }), "e");
  // A reach that is not a number above a mouse's is a mouse's.
  for (const reach of [Number.NaN, -24, 0, 3, Number.POSITIVE_INFINITY]) {
    assertEquals(handleAt(box, { x: 220, y: 220 }, 1, { reach }), undefined, String(reach));
    assertEquals(handleAt(box, { x: 204, y: 204 }, 1, { reach }), "se", String(reach));
  }
});
