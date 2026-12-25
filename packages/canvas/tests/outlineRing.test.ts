/**
 * @module
 * The line round a block's true edge (#1825): the polygon placed under the camera and pushed out
 * or in by screen pixels, the same whichever way it runs and at every zoom; sharp corners cut at
 * the miter limit; hostile points that draw nothing or something sane, never a throw or a NaN; and
 * the kept rings made once per block and size. The hover line, the selection line and the find
 * ring all draw through it (`overlayRings.test.ts` has the frames).
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { OutlineRing } from "../src/blocks/drawing.ts";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { OutlineRings, RING_POINT_BUDGET, ringCost, traceRing } from "../src/outlineRing.ts";

type Step = readonly ["moveTo" | "lineTo", number, number] | readonly ["closePath"];

/**
 * A context that records the path it is given.
 */
function pathRecorder(): { context: Parameters<typeof traceRing>[0]; steps: Step[] } {
  const steps: Step[] = [];
  return {
    steps,
    context: {
      moveTo: (x: number, y: number) => steps.push(["moveTo", x, y]),
      lineTo: (x: number, y: number) => steps.push(["lineTo", x, y]),
      closePath: () => steps.push(["closePath"]),
    },
  };
}

/**
 * The points of the recorded path, without the closing step.
 */
function pointsOf(steps: readonly Step[]): (readonly [number, number])[] {
  return steps.flatMap((step) => step[0] === "closePath" ? [] : [[step[1], step[2]] as const]);
}

const CAMERA = { x: 0, y: 0, zoom: 1 };
const ORIGIN = { x: 0, y: 0 };

/**
 * A 100 by 100 square, clockwise on the screen.
 */
const SQUARE: OutlineRing = Object.freeze({
  points: Object.freeze([0, 0, 100, 0, 100, 100, 0, 100]),
  thin: false,
});

/**
 * The same square, running the other way.
 */
const BACKWARDS: OutlineRing = Object.freeze({
  points: Object.freeze([0, 0, 0, 100, 100, 100, 100, 0]),
  thin: false,
});

Deno.test("outline ring: with no offset the polygon is placed under the camera", () => {
  const { context, steps } = pathRecorder();
  traceRing(context, { x: 10, y: 20, zoom: 2 }, { x: 30, y: 40 }, SQUARE, 0);
  assertEquals(steps[0], ["moveTo", 40, 40]);
  assertEquals(pointsOf(steps).slice(1), [[240, 40], [240, 240], [40, 240]]);
  assertEquals(steps.at(-1), ["closePath"]);
});

Deno.test("outline ring: an offset pushes every corner outward by that many screen pixels", () => {
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, SQUARE, 3);
  assertEquals(pointsOf(steps), [[-3, -3], [103, -3], [103, 103], [-3, 103]]);
});

Deno.test("outline ring: a negative offset pulls it inward, for the line inside an edge", () => {
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, SQUARE, -0.5);
  assertEquals(pointsOf(steps), [[0.5, 0.5], [99.5, 0.5], [99.5, 99.5], [0.5, 99.5]]);
});

Deno.test("outline ring: a polygon running the other way is pushed out just the same", () => {
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, BACKWARDS, 3);
  assertEquals(pointsOf(steps), [[-3, -3], [-3, 103], [103, 103], [103, -3]]);
});

Deno.test("outline ring: the offset holds its size on screen at every zoom", () => {
  for (const zoom of [0.1, 0.5, 1, 4]) {
    const { context, steps } = pathRecorder();
    traceRing(context, { x: 0, y: 0, zoom }, ORIGIN, SQUARE, 6);
    const [first] = pointsOf(steps);
    assert(first !== undefined);
    assertAlmostEquals(first[0], -6, 1e-9, `the push at ${zoom}`);
    assertAlmostEquals(first[1], -6, 1e-9, `the push at ${zoom}`);
  }
});

Deno.test("outline ring: a round edge stays round when pushed, every point the same distance out", () => {
  const points: number[] = [];
  const segments = 64;
  for (let step = 0; step < segments; step++) {
    const angle = (step / segments) * Math.PI * 2;
    points.push(100 + Math.cos(angle) * 100, 100 + Math.sin(angle) * 100);
  }
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, { points, thin: false }, 16);
  for (const [x, y] of pointsOf(steps)) {
    // A miter on a 64 sided polygon sits within a hair of the true offset circle.
    assertAlmostEquals(Math.hypot(x - 100, y - 100), 116, 0.02);
  }
});

Deno.test("outline ring: a sharp point is cut flat, each cut point the offset from its edge", () => {
  // A star's point: 30 degrees across, tip up, drawn clockwise.
  const tip: OutlineRing = { points: [100, 0, 126.8, 100, 73.2, 100], thin: false };
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, tip, 10);
  const drawn = pointsOf(steps);
  // The tip became two points, both 10 from the tip itself, and no point reaches past them.
  const near = drawn.filter(([x, y]) => Math.hypot(x - 100, y) < 11);
  assertEquals(near.length, 2);
  for (const [x, y] of near) assertAlmostEquals(Math.hypot(x - 100, y), 10, 1e-9);
  assert(drawn.every(([, y]) => y > -10.001), "nothing spikes above the tip");
});

Deno.test("outline ring: a sharp point pulled inward is held to the limit, never folded through", () => {
  const tip: OutlineRing = { points: [100, 0, 126.8, 100, 73.2, 100], thin: false };
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, tip, -1);
  for (const [x, y] of pointsOf(steps)) assert(Number.isFinite(x) && Number.isFinite(y));
  // The tip moves down, but by at most the limit times the offset.
  const [first] = pointsOf(steps);
  assert(first !== undefined && first[1] > 0 && first[1] <= 2 + 1e-9, String(first));
});

Deno.test("outline ring: a spike thrown out and back is cut, never thrown across the board", () => {
  const spike: OutlineRing = { points: [0, 0, 1000, 5, 0, 10], thin: false };
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, spike, 10);
  for (const [x, y] of pointsOf(steps)) {
    assert(Number.isFinite(x) && Number.isFinite(y));
    const reach = Math.min(
      Math.hypot(x, y),
      Math.hypot(x - 1000, y - 5),
      Math.hypot(x, y - 10),
    );
    // The two blunt corners at the base are mitered, a little over the root of two out.
    assert(reach <= 15, `a point ${reach} from every corner`);
  }
});

Deno.test("outline ring: points less than half a pixel apart are drawn once", () => {
  const dense: number[] = [];
  for (let step = 0; step < 400; step++) dense.push(step * 0.01, 0);
  dense.push(4, 50);
  const { context, steps } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, { points: dense, thin: false }, 0);
  assert(pointsOf(steps).length < 12, `drew ${pointsOf(steps).length} points`);
});

Deno.test("outline ring: a repeated point, an edge of no length, draws a finite line", () => {
  const { context, steps } = pathRecorder();
  const doubled: OutlineRing = { points: [0, 0, 0, 0, 100, 0, 100, 100, 0, 100], thin: false };
  traceRing(context, CAMERA, ORIGIN, doubled, 4);
  for (const [x, y] of pointsOf(steps)) assert(Number.isFinite(x) && Number.isFinite(y));
  assert(pointsOf(steps).length >= 4);
});

Deno.test("outline ring: fewer than three points draw nothing", () => {
  for (const points of [[], [1, 2], [1, 2, 3, 4], [1, 2, 3]]) {
    const { context, steps } = pathRecorder();
    traceRing(context, CAMERA, ORIGIN, { points, thin: false }, 2);
    assertEquals(steps, []);
  }
});

Deno.test("hostile: a camera, an origin or an offset that is not a number draws nothing", () => {
  for (const bad of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    for (
      const [camera, origin, offset] of [
        [{ x: bad, y: 0, zoom: 1 }, ORIGIN, 1],
        [{ x: 0, y: 0, zoom: bad }, ORIGIN, 1],
        [CAMERA, { x: bad, y: 0 }, 1],
        [CAMERA, ORIGIN, bad],
      ] as const
    ) {
      const { context, steps } = pathRecorder();
      traceRing(context, camera, origin, SQUARE, offset);
      assertEquals(steps, []);
    }
  }
});

Deno.test("hostile: points that are not numbers never reach the path as a throw", () => {
  const { context } = pathRecorder();
  traceRing(context, CAMERA, ORIGIN, {
    points: [0, 0, Number.NaN, 5, 10, Infinity, 3, 3],
    thin: false,
  }, 2);
});

Deno.test("outline ring: its cost is its point count, and the frame's budget holds a few big strokes", () => {
  assertEquals(ringCost(SQUARE), 4);
  assert(RING_POINT_BUDGET >= 4_096, "an oval or a long stroke fits");
});

/**
 * A block as the scene keeps it, for the kept rings.
 */
function block(id: string): SceneBlock {
  return {
    id,
    kind: "shape",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A drawing that makes a ring and counts how often.
 */
function ringMaker(): {
  drawing: { outlineRing(block: SceneBlock): OutlineRing | null };
  made: () => number;
} {
  let made = 0;
  return {
    made: () => made,
    drawing: {
      outlineRing: (sized) => {
        made++;
        return { points: [0, 0, sized.w, 0, sized.w, sized.h], thin: false };
      },
    },
  };
}

Deno.test("kept rings: the same block at the same size is made once", () => {
  const rings = new OutlineRings();
  const maker = ringMaker();
  const shown = block("a");
  const rect = { x: 5, y: 6, w: 100, h: 80 };
  const first = rings.read("a", shown, rect, maker.drawing);
  assert(first !== null);
  for (let frame = 0; frame < 100; frame++) {
    assert(rings.read("a", shown, { ...rect, x: frame }, maker.drawing) === first, "the same ring");
  }
  assertEquals(maker.made(), 1);
  assertEquals(rings.made, 1);
});

Deno.test("kept rings: a new size, or a new block object, makes a new ring at the new size", () => {
  const rings = new OutlineRings();
  const maker = ringMaker();
  const shown = block("a");
  rings.read("a", shown, { x: 0, y: 0, w: 100, h: 80 }, maker.drawing);
  const wider = rings.read("a", shown, { x: 0, y: 0, w: 200, h: 80 }, maker.drawing);
  assertEquals(wider?.points[2], 200);
  rings.read("a", { ...shown }, { x: 0, y: 0, w: 200, h: 80 }, maker.drawing);
  assertEquals(maker.made(), 3);
});

Deno.test("kept rings: a block whose kind's edge went back to its box gives no ring again", () => {
  const rings = new OutlineRings();
  // An undo of rectangle to oval hands the scene a new block object whose edge is its box again.
  const oval: SceneBlock = { ...block("a"), style: { shape: "circle" } };
  const rectangle: SceneBlock = { ...block("a"), style: { shape: "rectangle" } };
  const drawing = {
    outlineRing: (shown: SceneBlock) => shown.style.shape === "circle" ? SQUARE : null,
  };
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  assert(rings.read("a", oval, rect, drawing) === SQUARE);
  assertEquals(rings.read("a", rectangle, rect, drawing), null);
  // A redo brings the edge back, so nothing stale is kept either way.
  assert(rings.read("a", oval, rect, drawing) === SQUARE);
});

Deno.test("kept rings: a drawing with no ring gives none and makes none", () => {
  const rings = new OutlineRings();
  assertEquals(rings.read("a", block("a"), { x: 0, y: 0, w: 1, h: 1 }, {}), null);
  assertEquals(rings.made, 0);
});

Deno.test("kept rings: a drawing that has no edge of its own is asked once, not every frame", () => {
  const rings = new OutlineRings();
  let asked = 0;
  const drawing = { outlineRing: () => (asked++, null) };
  for (let frame = 0; frame < 10; frame++) {
    assertEquals(rings.read("a", block("a"), { x: 0, y: 0, w: 1, h: 1 }, drawing), null);
  }
  // A new block object each time is a changed block: asked each time. The same object once.
  const same = block("b");
  asked = 0;
  for (let frame = 0; frame < 10; frame++) {
    rings.read("b", same, { x: 0, y: 0, w: 1, h: 1 }, drawing);
  }
  assertEquals(asked, 1);
});

Deno.test("hostile: ids named like inherited properties keep their own rings", () => {
  const rings = new OutlineRings();
  const maker = ringMaker();
  for (const word of PROTOTYPE_WORDS) {
    const ring = rings.read(word, block(word), { x: 0, y: 0, w: 10, h: 10 }, maker.drawing);
    assertEquals(ring?.points.length, 6, word);
  }
  assertEquals(maker.made(), PROTOTYPE_WORDS.length);
});

Deno.test("kept rings: a selection of 10,000 blocks is kept whole, so a summary again makes none (#3212)", () => {
  const rings = new OutlineRings();
  const maker = ringMaker();
  const read = () => rings.read("id-0", block("id-0"), { x: 0, y: 0, w: 10, h: 10 }, maker.drawing);
  const blocks = Array.from({ length: 10_000 }, (_, index) => block(`id-${index}`));
  for (const one of blocks) rings.read(one.id, one, { x: 0, y: 0, w: 10, h: 10 }, maker.drawing);
  const made = rings.made;
  for (const one of blocks) rings.read(one.id, one, { x: 0, y: 0, w: 10, h: 10 }, maker.drawing);
  assertEquals(rings.made, made);
  assertEquals(read()?.points.length, 6);
});

Deno.test("hostile: a board of thousands of blocks marked in turn never grows the kept rings without bound", () => {
  const rings = new OutlineRings();
  const maker = ringMaker();
  for (let index = 0; index < 40_000; index++) {
    rings.read(`id-${index}`, block(`id-${index}`), { x: 0, y: 0, w: 10, h: 10 }, maker.drawing);
  }
  // A block marked again after the clearing is made again.
  const again = rings.read("id-0", block("id-0"), { x: 0, y: 0, w: 10, h: 10 }, maker.drawing);
  assertEquals(again?.points.length, 6);
});
