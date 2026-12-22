import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { MAX_SIZE_MATCHES, SizeTargets } from "../src/sizeGuides.ts";
import { snapResize, SnapTargets } from "../src/snapping.ts";

/**
 * The edges a resize drags, named.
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
 * A block 100 wide and 60 high, far enough from the resized box that no edge or center line
 * lines up with it.
 */
const NEIGHBOR: Rect = { x: 1000, y: 777, w: 100, h: 60 };

Deno.test("size targets: the nearest size within reach, none outside it", () => {
  const targets = new SizeTargets([NEIGHBOR, { x: 0, y: 0, w: 140, h: 30 }]);
  assertEquals(targets.nearest("x", 103, 6), 100);
  assertEquals(targets.nearest("x", 137, 6), 140);
  assertEquals(targets.nearest("x", 120, 6), undefined);
  assertEquals(targets.nearest("y", 33, 6), 30);
  assertEquals(targets.nearest("y", 57, 6), 60);
});

Deno.test("size targets: between two sizes the nearer to the asked size wins", () => {
  const targets = new SizeTargets([
    { x: 0, y: 0, w: 98, h: 10 },
    { x: 0, y: 0, w: 101, h: 10 },
  ]);
  assertEquals(targets.nearest("x", 100.2, 6), 101);
  assertEquals(targets.nearest("x", 99, 6), 98);
});

Deno.test("size targets: the guide lists the resized box then the nearest matches, at most four", () => {
  const rects = Array.from({ length: 10 }, (_, at) => ({ x: at * 500, y: 0, w: 80, h: 80 }));
  const targets = new SizeTargets(rects);
  const box = { x: 1400, y: 0, w: 80, h: 33 };
  const guide = targets.guide("x", box, 1e-9);
  assert(guide !== undefined);
  assertEquals(guide.axis, "x");
  assertEquals(guide.size, 80);
  assertEquals(guide.boxes.length, 1 + MAX_SIZE_MATCHES);
  assertEquals(guide.boxes[0], box);
  assertEquals(guide.boxes[1]?.x, 1500, "the nearest comes first");
  assertEquals(targets.guide("y", box, 1e-9), undefined, "no block is 33 high");
});

Deno.test("size targets: ten thousand blocks of one size cost a bounded walk and a short guide", () => {
  const rects = Array.from({ length: 10_000 }, (_, at) => ({ x: at * 120, y: 0, w: 100, h: 60 }));
  const targets = new SizeTargets(rects);
  const guide = targets.guide("x", { x: 0, y: 90, w: 100, h: 40 }, 1e-9);
  assertEquals(guide?.boxes.length, 1 + MAX_SIZE_MATCHES);
  assertEquals(targets.nearest("x", 101, 6), 100);
});

Deno.test("size targets: hostile rectangles, sizes and reach are left out or refused", () => {
  const bad: unknown[] = [
    null,
    undefined,
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: -5, h: 10 },
    { x: 0, y: 0, w: 0, h: 10 },
    { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 },
    "box",
  ];
  const targets: SizeTargets = Reflect.construct(SizeTargets, [[...bad, NEIGHBOR]]);
  assertEquals(targets.nearest("x", 100, 6), 100);
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value) && value > 0) continue;
    assertEquals(targets.nearest("x", value, 6), undefined, `size ${value}`);
    assertEquals(targets.nearest("x", 100, value), undefined, `reach ${value}`);
    assertEquals(targets.guide("x", { x: 0, y: 0, w: value, h: 10 }, 0), undefined);
  }
  assertEquals(new SizeTargets([]).nearest("x", 1, 6), undefined);
  const text: SizeTargets = Reflect.construct(SizeTargets, ["rects"]);
  assertEquals(text.nearest("x", 1, 6), undefined);
  assertEquals(targets.guide("x", NEIGHBOR, Number.NaN), undefined);
});

Deno.test("size targets: prototype names as an axis read the heights and touch nothing", async () => {
  const targets = new SizeTargets([NEIGHBOR]);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(Reflect.apply(targets.nearest, targets, [word, 60, 6]), 60, `axis ${word}`);
    }
  });
});

Deno.test("resize snap: the right edge pulled to a neighbor's width, the left staying put", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  const snapped = snapResize(targets, { x: 10, y: 10, w: 104, h: 37 }, dragging("right"), 6);
  assertEquals(snapped.rect, { x: 10, y: 10, w: 100, h: 37 });
  assertEquals(snapped.sizes.length, 1);
  assertEquals(snapped.sizes[0]?.axis, "x");
  assertEquals(snapped.sizes[0]?.size, 100);
  assertEquals(snapped.sizes[0]?.boxes, [snapped.rect, NEIGHBOR]);
});

Deno.test("resize snap: the left edge gives way, the right staying put, in both directions", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  const snapped = snapResize(targets, { x: 6, y: 10, w: 104, h: 37 }, dragging("left"), 6);
  assertEquals(snapped.rect, { x: 10, y: 10, w: 100, h: 37 });
  const flipped = snapResize(targets, { x: 110, y: 10, w: -104, h: 37 }, dragging("left"), 6);
  assertEquals(flipped.rect.w, 100);
  // The dragged edge is the one at 110, now on the right; the one at 6 stays.
  assertEquals(flipped.rect.x, 6, "the edge not dragged stays");
});

Deno.test("resize snap: the height snaps the same way along the vertical axis", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  const snapped = snapResize(targets, { x: 10, y: 10, w: 40, h: 57 }, dragging("bottom"), 6);
  assertEquals(snapped.rect, { x: 10, y: 10, w: 40, h: 60 });
  assertEquals(snapped.sizes.map((guide) => guide.axis), ["y"]);
  const top = snapResize(targets, { x: 10, y: 14, w: 40, h: 56 }, dragging("top"), 6);
  assertEquals(top.rect, { x: 10, y: 10, w: 40, h: 60 });
});

Deno.test("resize snap: a corner snaps both sizes, each marked", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  const snapped = snapResize(
    targets,
    { x: 10, y: 10, w: 103, h: 58 },
    dragging("right", "bottom"),
    6,
  );
  assertEquals(snapped.rect, { x: 10, y: 10, w: 100, h: 60 });
  assertEquals(snapped.sizes.map((guide) => guide.axis).sort(), ["x", "y"]);
});

Deno.test("resize snap: an edge on another block's line wins over the size", () => {
  // The neighbor's left line is 1000; the pointer asks for a right edge at 1002, which the line
  // takes, so the width is 96 and no size is marked.
  const targets = new SnapTargets([NEIGHBOR]);
  const snapped = snapResize(targets, { x: 904, y: 10, w: 98, h: 37 }, dragging("right"), 6);
  assertEquals(snapped.rect.x + snapped.rect.w, 1000);
  assertEquals(snapped.rect.w, 96);
  assertEquals(snapped.sizes, []);
});

Deno.test("resize snap: a width out of reach, snapping off or an axis not dragged marks nothing", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  const far = snapResize(targets, { x: 10, y: 10, w: 120, h: 37 }, dragging("right"), 6);
  assertEquals([far.rect.w, far.sizes], [120, []]);
  for (const threshold of [0, -6, Number.NaN, Number.POSITIVE_INFINITY]) {
    const off = snapResize(targets, { x: 10, y: 10, w: 104, h: 37 }, dragging("right"), threshold);
    assertEquals([off.rect.w, off.sizes], [104, []]);
  }
  // The height is not dragged, so its closeness to 60 is not a snap and not a mark.
  const still = snapResize(targets, { x: 10, y: 10, w: 40, h: 58 }, dragging("right"), 6);
  assertEquals([still.rect.h, still.sizes], [58, []]);
});

Deno.test("resize snap: a size that already matches is marked without moving the box", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  const snapped = snapResize(targets, { x: 10, y: 10, w: 100, h: 37 }, dragging("right"), 6);
  assertEquals(snapped.rect, { x: 10, y: 10, w: 100, h: 37 });
  assertEquals(snapped.sizes.length, 1);
});

Deno.test("resize snap: hostile numbers in the box give no size mark and no crash", () => {
  const targets = new SnapTargets([NEIGHBOR]);
  for (const value of NUMERIC_EDGES) {
    const snapped = snapResize(targets, { x: 0, y: 0, w: value, h: 40 }, dragging("right"), 6);
    assert(Array.isArray(snapped.sizes), `width ${value}`);
    if (!Number.isFinite(value)) assertEquals(snapped.sizes, []);
  }
});

Deno.test("resize snap: a size under the minimum is not taken", () => {
  const targets = new SnapTargets([{ x: 500, y: 500, w: 0.4, h: 0.4 }]);
  const snapped = snapResize(targets, { x: 0, y: 0, w: 3, h: 3 }, dragging("right"), 6);
  assertEquals(snapped.rect.w, 3);
  assertEquals(snapped.sizes, []);
});
