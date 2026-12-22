/**
 * @module
 * Blocks gliding to a new place (#510, #1730): `glides` passing moves shorter than `GLIDE_LEAST`
 * and anything not finite, and `BlockGlides` drawing a block part of the way along on the motion
 * it is given (`duration-base` on `ease-out-soft`), carrying on from where it is drawn when moved
 * again, and landing when its time is up, at once under reduced motion. Boundary: a glide at its
 * first and last moment, a clock stepping back. Hostile: ids named like inherited properties, NaN
 * and infinite places, thousands at once.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BlockGlides, boxOf, GLIDE_LEAST, glides, MOST_GLIDING } from "../src/blockGlides.ts";
import { MotionPolicy } from "@notorious/ui/motion";
import { sceneMotion } from "../src/canvasMotion.ts";

/**
 * The scene's motion over a system that asks for reduced motion or not.
 */
function motionFor(reduced: boolean) {
  const query = { matches: reduced, addEventListener: () => {}, removeEventListener: () => {} };
  return sceneMotion(new MotionPolicy({ query, root: null }));
}

/**
 * A motion whose curve is a plain cubic ease out, so a glide's places are easy to work out.
 */
const MOTION = { baseMs: 200, outSoft: (progress: number) => 1 - (1 - progress) ** 3 };
const GLIDE_MS = MOTION.baseMs;

Deno.test("glides: a move glides from GLIDE_LEAST, past the largest nudge", () => {
  const from = { x: 0, y: 0 };
  assert(GLIDE_LEAST > 10);
  assert(!glides(from, { x: 10, y: 0 }));
  assert(!glides(from, { x: GLIDE_LEAST - 0.01, y: 0 }));
  assert(glides(from, { x: GLIDE_LEAST, y: 0 }));
  assert(glides(from, { x: 12, y: 12 }));
  assert(!glides(from, from));
});

Deno.test("glides: hostile: places that are not finite never glide", () => {
  const from = { x: 0, y: 0 };
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert(!glides(from, { x: bad, y: 0 }));
    assert(!glides({ x: 0, y: bad }, { x: 500, y: 0 }));
  }
  assert(glides({ x: -Number.MAX_VALUE / 2, y: 0 }, { x: 0, y: 0 }));
});

Deno.test("glides: a glide is drawn part of the way along, then lands when its time is up", () => {
  const glidesNow = new BlockGlides();
  glidesNow.start("a", { x: 0, y: 0 }, { x: 400, y: -200 }, 1_000);
  assertEquals(glidesNow.at("a", 1_000, MOTION), { x: 0, y: 0 });
  const half = glidesNow.at("a", 1_000 + GLIDE_MS / 2, MOTION);
  assertAlmostEquals(half?.x ?? 0, 350);
  assertAlmostEquals(half?.y ?? 0, -175);
  const middle = glidesNow.step(1_000 + GLIDE_MS / 2, MOTION);
  assertEquals([middle.places.size, middle.landed], [1, []]);
  const end = glidesNow.step(1_000 + GLIDE_MS, MOTION);
  assertEquals([end.places.size, end.landed, glidesNow.size], [0, ["a"], 0]);
  assertEquals(glidesNow.at("a", 2_000, MOTION), undefined);
});

Deno.test("glides: moved again mid-glide, a block carries on from where it is drawn", () => {
  const glidesNow = new BlockGlides();
  glidesNow.start("a", { x: 0, y: 0 }, { x: 400, y: 0 }, 0);
  const drawn = glidesNow.at("a", GLIDE_MS / 2, MOTION);
  assert(drawn !== undefined);
  glidesNow.start("a", drawn, { x: 0, y: 0 }, GLIDE_MS / 2);
  assertEquals(glidesNow.at("a", GLIDE_MS / 2, MOTION), drawn);
  assertEquals(glidesNow.size, 1);
  // The first glide's end no longer lands it: the second runs its own GLIDE_MS.
  assertEquals(glidesNow.step(GLIDE_MS, MOTION).landed, []);
  assertEquals(glidesNow.step(GLIDE_MS * 1.5, MOTION).landed, ["a"]);
});

Deno.test("glides: boundary: a clock stepping back draws the start, and drop and clear end", () => {
  const glidesNow = new BlockGlides();
  glidesNow.start("a", { x: 10, y: 20 }, { x: 410, y: 20 }, 500);
  assertEquals(glidesNow.at("a", 0, MOTION), { x: 10, y: 20 });
  assert(glidesNow.has("a"));
  assert(glidesNow.drop("a"));
  assert(!glidesNow.drop("a"));
  glidesNow.start("b", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  glidesNow.start("c", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  // Stepped to the end of time, every glide lands at once, as a press lands them.
  assertEquals(glidesNow.step(Number.POSITIVE_INFINITY, MOTION), {
    places: new Map(),
    landed: ["b", "c"],
  });
  glidesNow.start("b", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  glidesNow.clear();
  assertEquals(glidesNow.step(10, MOTION), { places: new Map(), landed: [] });
});

Deno.test("glides: the start and end given are copied, not kept", () => {
  const glidesNow = new BlockGlides();
  const from = { x: 0, y: 0 };
  const to = { x: 100, y: 0 };
  glidesNow.start("a", from, to, 0);
  from.x = 999;
  to.x = 999;
  assertAlmostEquals(glidesNow.at("a", GLIDE_MS / 2, MOTION)?.x ?? 0, 87.5);
});

Deno.test("glides: hostile: thousands glide and land in one step each", () => {
  const glidesNow = new BlockGlides();
  for (let at = 0; at < MOST_GLIDING; at++) {
    glidesNow.start(`n${at}`, { x: 0, y: 0 }, { x: at, y: at }, 0);
  }
  const started = performance.now();
  assertEquals(glidesNow.step(GLIDE_MS / 3, MOTION).places.size, MOST_GLIDING);
  assertEquals(glidesNow.step(GLIDE_MS, MOTION).landed.length, MOST_GLIDING);
  assertFasterThan(performance.now() - started, 50, "the time limit");
});

Deno.test("glides: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const glidesNow = new BlockGlides();
    for (const word of PROTOTYPE_WORDS) glidesNow.start(word, { x: 0, y: 0 }, { x: 50, y: 0 }, 0);
    assertEquals(glidesNow.size, PROTOTYPE_WORDS.length);
    assertEquals([...glidesNow.step(GLIDE_MS / 2, MOTION).places.keys()], [...PROTOTYPE_WORDS]);
    assertEquals(glidesNow.step(GLIDE_MS, MOTION).landed, [...PROTOTYPE_WORDS]);
  });
});

Deno.test("glides: the kit's motion glides over duration-base on ease-out-soft", () => {
  const motion = motionFor(false);
  const glidesNow = new BlockGlides();
  glidesNow.start("a", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  const half = glidesNow.at("a", motion.baseMs / 2, motion)?.x ?? 0;
  assertAlmostEquals(half, 100 * motion.outSoft(0.5), 1e-9);
  assert(half > 50, "easing out: past halfway at half the time");
  assertEquals(glidesNow.step(motion.baseMs - 1, motion).landed, []);
  assertEquals(glidesNow.step(motion.baseMs, motion).landed, ["a"]);
});

Deno.test("glides: reduced motion lands every glide at once", () => {
  const still = motionFor(true);
  const glidesNow = new BlockGlides();
  glidesNow.start("a", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  assertEquals(glidesNow.at("a", 0, still), { x: 100, y: 0 });
  assertEquals(glidesNow.step(0, still).landed, ["a"]);
});

Deno.test("glides: a step reuses its map and list, so a frame allocates only its places", () => {
  const glidesNow = new BlockGlides();
  glidesNow.start("a", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  const first = glidesNow.step(10, MOTION);
  const second = glidesNow.step(20, MOTION);
  assert(first.places === second.places && first.landed === second.landed);
});

/**
 * What the scene tells a glide about every block: the board's last box, and nothing shown ahead.
 */
function known(boxes: Record<string, { x: number; y: number; w: number; h: number }>) {
  return (id: string) => ({ before: boxes[id], shownAhead: false });
}

const FRAME_BEFORE = { x: 0, y: 0, w: 400, h: 300 };
const MOVING = { ...MOTION, reduced: false };

Deno.test("glides: a frame fitted to its contents glides its box, a size as well as a place (#2478)", () => {
  const glidesNow = new BlockGlides();
  const fitted = { id: "f", kind: "frame", x: 40, y: 30, w: 200, h: 150 };
  const from = glidesNow.glidersOf([fitted], MOVING, known({ f: FRAME_BEFORE }));
  assertEquals([...from.keys()], ["f"]);
  assertEquals(from.get("f"), FRAME_BEFORE);
  glidesNow.start("f", FRAME_BEFORE, fitted, 1_000);
  assertEquals(glidesNow.at("f", 1_000, MOTION), FRAME_BEFORE);
  const half = glidesNow.at("f", 1_000 + GLIDE_MS / 2, MOTION);
  // 1 - (1 - 0.5) ** 3 = 0.875 of the way, in each of the four numbers.
  assertAlmostEquals(half?.x ?? 0, 35);
  assertAlmostEquals(half?.y ?? 0, 26.25);
  assertAlmostEquals(half?.w ?? 0, 400 - 200 * 0.875);
  assertAlmostEquals(half?.h ?? 0, 300 - 150 * 0.875);
  const end = glidesNow.step(1_000 + GLIDE_MS, MOTION);
  assertEquals([end.places.size, end.landed], [0, ["f"]]);
  // The box the board has was never touched: the glide only says where to draw.
  assertEquals(fitted, { id: "f", kind: "frame", x: 40, y: 30, w: 200, h: 150 });
});

Deno.test("glides: a frame that only changes size glides when it changes as much as a move does", () => {
  const glidesNow = new BlockGlides();
  const small = { id: "f", kind: "frame", x: 0, y: 0, w: 400 - GLIDE_LEAST + 1, h: 300 };
  assertEquals(glidesNow.glidersOf([small], MOVING, known({ f: FRAME_BEFORE })).size, 0);
  const enough = { ...small, w: 400 - GLIDE_LEAST };
  assertEquals(glidesNow.glidersOf([enough], MOVING, known({ f: FRAME_BEFORE })).size, 1);
});

Deno.test("glides: any other kind resized by a command jumps, as it did", () => {
  const glidesNow = new BlockGlides();
  for (const kind of ["note", "sticky", "image", "table", "shape", "no-such-kind"]) {
    const resized = { id: "b", kind, x: 0, y: 0, w: 100, h: 100 };
    const before = { x: 0, y: 0, w: 400, h: 300 };
    assertEquals(glidesNow.glidersOf([resized], MOVING, known({ b: before })).size, 0, kind);
  }
  // A block with no kind given (a caller that does not know it) is never a frame.
  const unknown = { id: "b", x: 0, y: 0, w: 100, h: 100 };
  assertEquals(glidesNow.glidersOf([unknown], MOVING, known({ b: FRAME_BEFORE })).size, 0);
});

Deno.test("glides: a fit under reduced motion, or shown ahead already, does not glide", () => {
  const glidesNow = new BlockGlides();
  const fitted = { id: "f", kind: "frame", x: 40, y: 30, w: 200, h: 150 };
  const still = { ...MOTION, reduced: true };
  assertEquals(glidesNow.glidersOf([fitted], still, known({ f: FRAME_BEFORE })).size, 0);
  const ahead = glidesNow.glidersOf([fitted], MOVING, () => ({
    before: FRAME_BEFORE,
    shownAhead: true,
  }));
  assertEquals(ahead.size, 0);
});

Deno.test("glides: a fit changed again just after it began carries on from the box it is drawn at", () => {
  const glidesNow = new BlockGlides();
  const fitted = { id: "f", kind: "frame", x: 40, y: 30, w: 200, h: 150 };
  // The glide began a moment ago, so the frame is drawn almost where it was.
  glidesNow.start("f", FRAME_BEFORE, fitted, performance.now());
  const back = { id: "f", kind: "frame", x: 0, y: 0, w: 600, h: 300 };
  const from = glidesNow.glidersOf(
    [back],
    MOVING,
    (id) => ({ before: id === "f" ? fitted : undefined, shownAhead: false }),
  );
  const start = from.get("f");
  assert(start !== undefined, "the undo glides from the drawn box");
  assert(Math.abs((start.w ?? 0) - 400) < 25 && Math.abs((start.h ?? 0) - 300) < 25);
  assert(Math.abs(start.x) < 5 && Math.abs(start.y) < 5);
});

Deno.test("glides: hostile: a size that is not a number never glides, and a box with no size keeps the board's", () => {
  const glidesNow = new BlockGlides();
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const fitted = { id: "f", kind: "frame", x: 0, y: 0, w: bad, h: 150 };
    assertEquals(glidesNow.glidersOf([fitted], MOVING, known({ f: FRAME_BEFORE })).size, 0);
  }
  // A glide of a place alone draws no size, so the scene keeps the box the board has.
  glidesNow.start("p", { x: 0, y: 0 }, { x: 100, y: 0 }, 0);
  assertEquals(glidesNow.at("p", GLIDE_MS / 2, MOTION)?.w, undefined);
  assertEquals(boxOf({ x: 5, y: 6 }, { w: 7, h: 8 }), { x: 5, y: 6, w: 7, h: 8 });
  assertEquals(boxOf({ x: 5, y: 6, w: 70, h: 80 }, { w: 7, h: 8 }), { x: 5, y: 6, w: 70, h: 80 });
});

Deno.test("glides: the cap is exact: 2,000 moved blocks glide, 2,001 jump (#1730)", () => {
  const moved = (count: number) => {
    const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
    const blocks = Array.from({ length: count }, (_, at) => {
      boxes[`n${at}`] = { x: 0, y: 0, w: 10, h: 10 };
      return { id: `n${at}`, kind: "note", x: 100, y: 100, w: 10, h: 10 };
    });
    return { blocks, boxes };
  };
  const within = moved(MOST_GLIDING);
  assertEquals(
    new BlockGlides().glidersOf(within.blocks, MOVING, known(within.boxes)).size,
    MOST_GLIDING,
  );
  const past = moved(MOST_GLIDING + 1);
  assertEquals(new BlockGlides().glidersOf(past.blocks, MOVING, known(past.boxes)).size, 0);
  // Reduced motion jumps even a handful.
  const few = moved(3);
  const still = { ...MOTION, reduced: true };
  assertEquals(new BlockGlides().glidersOf(few.blocks, still, known(few.boxes)).size, 0);
  // Blocks that move less than a glide's least are not counted toward the cap.
  const nudged = moved(MOST_GLIDING + 5).blocks.map((block) => ({ ...block, x: 0.5, y: 0.5 }));
  const boxes = moved(MOST_GLIDING + 5).boxes;
  assertEquals(new BlockGlides().glidersOf(nudged, MOVING, known(boxes)).size, 0);
});
