/**
 * Smart drawing (#168, ADR-0255): `recognizeStroke` on recorded-style hand-drawn strokes. Ordinary:
 * a rough rectangle, ellipse, triangle (up and down) and diamond each become that shape in the
 * stroke's own box, a line becomes a line, a line with a head an arrow, a zigzag a scribble.
 * Boundary: the smallest stroke, the point cap, closure and straightness limits. Hostile: points
 * that are not numbers, past the board, a huge stroke, a stroke of one point, repeats, and strokes
 * that fit nothing, which stay strokes. The same points always give the same answer.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import {
  MAX_RECOGNIZED_POINTS,
  MIN_RECOGNIZED_SIZE,
  type RecognizedPoint,
  recognizeStroke,
} from "../src/blocks/strokeRecognition.ts";

/**
 * A small deterministic noise source, so a "hand" shakes the same way on every run.
 */
function shaky(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296 - 0.5;
  };
}

/**
 * Points along a closed or open path of corners, `perSide` samples between corners, each moved by
 * up to `wobble` in both directions.
 */
function along(
  corners: readonly (readonly [number, number])[],
  perSide: number,
  wobble: number,
  seed = 1,
): RecognizedPoint[] {
  const noise = shaky(seed);
  const points: RecognizedPoint[] = [];
  for (let side = 0; side < corners.length - 1; side++) {
    const from = corners[side];
    const to = corners[side + 1];
    if (from === undefined || to === undefined) continue;
    for (let step = 0; step < perSide; step++) {
      const share = step / perSide;
      points.push({
        x: from[0] + (to[0] - from[0]) * share + noise() * wobble,
        y: from[1] + (to[1] - from[1]) * share + noise() * wobble,
      });
    }
  }
  const last = corners.at(-1);
  if (last !== undefined) {
    points.push({ x: last[0] + noise() * wobble, y: last[1] + noise() * wobble });
  }
  return points;
}

/**
 * A rough ellipse of the given center and radii, drawn a little past where it began.
 */
function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  wobble: number,
): RecognizedPoint[] {
  const noise = shaky(7);
  return Array.from({ length: 120 }, (_, step) => {
    const angle = Math.PI * 2 * step / 112 - Math.PI / 2;
    return {
      x: cx + Math.cos(angle) * rx + noise() * wobble,
      y: cy + Math.sin(angle) * ry + noise() * wobble,
    };
  });
}

const RECTANGLE = along([[100, 100], [300, 100], [300, 220], [100, 220], [104, 108]], 30, 5);

Deno.test("recognize: a rough rectangle becomes a rectangle in the stroke's own box", () => {
  const found = recognizeStroke(RECTANGLE);
  assertEquals(found.type, "outline");
  if (found.type !== "outline") return;
  assertEquals(found.shape, "rectangle");
  assertEquals(found.flipY, false);
  assert(Math.abs(found.box.x - 100) < 6 && Math.abs(found.box.y - 100) < 6);
  assert(Math.abs(found.box.w - 200) < 10 && Math.abs(found.box.h - 120) < 10);
});

Deno.test("recognize: a rough ellipse and a rough circle become circles", () => {
  for (const [rx, ry] of [[80, 50], [60, 60]] as const) {
    const found = recognizeStroke(ellipse(400, 300, rx, ry, 4));
    assertEquals(found.type, "outline");
    if (found.type === "outline") assertEquals(found.shape, "circle");
  }
});

Deno.test("recognize: a triangle drawn point up is a triangle, point down a flipped one", () => {
  const up = recognizeStroke(along([[200, 100], [300, 260], [100, 260], [204, 108]], 30, 4));
  assertEquals(up.type, "outline");
  if (up.type === "outline") {
    assertEquals(up.shape, "triangle");
    assertEquals(up.flipY, false);
  }
  const down = recognizeStroke(along([[100, 100], [300, 100], [200, 260], [104, 108]], 30, 4));
  assertEquals(down.type, "outline");
  if (down.type === "outline") {
    assertEquals(down.shape, "triangle");
    assertEquals(down.flipY, true);
  }
});

Deno.test("recognize: a diamond becomes a rhombus", () => {
  const found = recognizeStroke(
    along([[200, 100], [300, 180], [200, 260], [100, 180], [204, 106]], 30, 4),
  );
  assertEquals(found.type, "outline");
  if (found.type === "outline") assertEquals(found.shape, "rhombus");
});

Deno.test("recognize: a rough straight line is a line from its first to its last point", () => {
  const found = recognizeStroke(along([[100, 100], [400, 160]], 60, 4));
  assertEquals(found.type, "line");
  if (found.type !== "line") return;
  assertEquals(found.arrow, false);
  assert(Math.abs(found.from.x - 100) < 4 && Math.abs(found.to.x - 400) < 4);
});

Deno.test("recognize: a line ending in a head is an arrow, to the tip", () => {
  const found = recognizeStroke(
    along([[100, 100], [400, 100], [370, 80], [400, 100], [370, 120]], 25, 2),
  );
  assertEquals(found.type, "line");
  if (found.type !== "line") return;
  assertEquals(found.arrow, true);
  assert(Math.abs(found.to.x - 400) < 6, "the tip is the line's end");
});

Deno.test("recognize: a curve, a hook and a head that passes the tip stay strokes", () => {
  const curve = Array.from({ length: 60 }, (_, at) => ({ x: at * 6, y: Math.sin(at / 9) * 60 }));
  assertEquals(recognizeStroke(curve).type, "none");
  assertEquals(recognizeStroke(along([[0, 0], [200, 0], [200, 120]], 40, 1)).type, "none");
  const pastTip = along([[0, 0], [200, 0], [260, 40]], 40, 1);
  assertEquals(recognizeStroke(pastTip).type, "none");
});

Deno.test("recognize: a zigzag over a box is a scribble with that box", () => {
  const zigzag = along(
    [[100, 100], [300, 120], [100, 140], [300, 160], [100, 180], [300, 200], [100, 220]],
    20,
    3,
  );
  const found = recognizeStroke(zigzag);
  assertEquals(found.type, "scribble");
  if (found.type === "scribble") {
    assert(found.box.w > 190 && found.box.h > 110);
  }
});

Deno.test("recognize: a squiggle that fits nothing stays a stroke", () => {
  const noise = shaky(3);
  const mess = Array.from({ length: 200 }, (_, at) => ({
    x: 200 + Math.cos(at / 7) * (40 + at / 2) + noise() * 30,
    y: 200 + Math.sin(at / 3) * 70 + noise() * 30,
  }));
  assertEquals(recognizeStroke(mess).type === "outline", false);
});

Deno.test("recognize: a line drawn out and back is no outline", () => {
  const there = along([[100, 100], [400, 104]], 40, 1);
  assertEquals(recognizeStroke([...there, ...[...there].reverse()]).type, "none");
});

Deno.test("recognize: a half drawn circle is not closed and is no circle", () => {
  const half = ellipse(400, 300, 80, 80, 1).slice(0, 55);
  assertEquals(recognizeStroke(half).type, "none");
});

Deno.test("recognize: boundary: the smallest read stroke and the one under it", () => {
  const stroke = (size: number) => along([[0, 0], [size, 0]], 8, 0);
  assertEquals(recognizeStroke(stroke(MIN_RECOGNIZED_SIZE - 1)).type, "none");
  // Long enough to be read as a stroke but under the shortest line it is not a connector.
  assertEquals(recognizeStroke(stroke(MIN_RECOGNIZED_SIZE + 1)).type, "none");
  assertEquals(recognizeStroke(stroke(60)).type, "line");
});

Deno.test("recognize: hostile: too few points, repeats and one point are none", () => {
  assertEquals(recognizeStroke([]).type, "none");
  assertEquals(recognizeStroke([{ x: 1, y: 1 }]).type, "none");
  assertEquals(recognizeStroke(Array.from({ length: 50 }, () => ({ x: 5, y: 5 }))).type, "none");
  assertEquals(
    recognizeStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }]).type,
    "none",
    "three points are not a stroke to read",
  );
});

Deno.test("recognize: hostile: a point that is not a finite number refuses the whole stroke", () => {
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge !== "number" || Number.isFinite(edge) && Math.abs(edge) <= 1e7) continue;
    const poisoned = [...RECTANGLE.slice(0, 40), { x: edge, y: 5 }, ...RECTANGLE.slice(40)];
    assertEquals(recognizeStroke(poisoned).type, "none", `x of ${edge}`);
    const upright = [...RECTANGLE.slice(0, 40), { x: 5, y: edge }, ...RECTANGLE.slice(40)];
    assertEquals(recognizeStroke(upright).type, "none", `y of ${edge}`);
  }
  // Input from outside is not typed: a point of text, no list, and a list holding nothing.
  const notNumbers = [...RECTANGLE.slice(0, 40), { x: "9", y: 4 }];
  assertEquals(Reflect.apply(recognizeStroke, undefined, [notNumbers]), { type: "none" });
  assertEquals(Reflect.apply(recognizeStroke, undefined, [null]), { type: "none" });
  assertEquals(Reflect.apply(recognizeStroke, undefined, [[null, undefined, 5]]), { type: "none" });
});

Deno.test("recognize: hostile: coordinates past the board are refused, not overflowed", () => {
  const far = along([[0, 0], [1e8, 0], [1e8, 1e8], [0, 1e8], [0, 0]], 30, 0);
  assertEquals(recognizeStroke(far).type, "none");
  const big = along([[-9e6, -9e6], [9e6, -9e6], [9e6, 9e6], [-9e6, 9e6], [-9e6, -9e6]], 30, 0);
  assertEquals(
    recognizeStroke(big).type,
    "outline",
    "a huge rectangle inside the board still reads",
  );
});

Deno.test("recognize: boundary: the point cap is read, one past it is not", () => {
  const long = (count: number) => {
    const per = Math.ceil(count / 4);
    return along([[0, 0], [400, 0], [400, 300], [0, 300], [0, 0]], per, 0).slice(0, count);
  };
  assertEquals(recognizeStroke(long(MAX_RECOGNIZED_POINTS)).type, "outline");
  assertEquals(recognizeStroke(long(MAX_RECOGNIZED_POINTS + 1)).type, "none");
});

Deno.test("recognize: thirty thousand points are read in a few milliseconds", () => {
  const points = along([[0, 0], [400, 0], [400, 300], [0, 300], [0, 0]], 7_499, 2);
  const started = performance.now();
  const found = recognizeStroke(points);
  const took = performance.now() - started;
  assertEquals(found.type, "outline");
  assertFasterThan(took, 50, `took ${took} ms`);
});

Deno.test("recognize: the same points always give the same answer, and are not changed", () => {
  const copy = RECTANGLE.map((point) => ({ ...point }));
  assertEquals(recognizeStroke(RECTANGLE), recognizeStroke(copy));
  assertEquals(copy, RECTANGLE);
});

Deno.test("recognize: many hands: each shape is read across thirty shaky seeds", () => {
  const drawings: readonly (readonly [string, (seed: number) => RecognizedPoint[]])[] = [
    ["rectangle", (seed) => along([[0, 0], [260, 0], [260, 150], [0, 150], [6, 8]], 30, 8, seed)],
    ["circle", (seed) => ellipse(150, 100, 110, 70, 7).slice(seed % 3)],
    ["triangle", (seed) => along([[130, 0], [260, 200], [0, 200], [134, 8]], 30, 8, seed)],
    [
      "rhombus",
      (seed) => along([[130, 0], [260, 100], [130, 200], [0, 100], [134, 6]], 30, 8, seed),
    ],
  ];
  for (const [shape, draw] of drawings) {
    for (let seed = 1; seed <= 30; seed++) {
      const found = recognizeStroke(draw(seed));
      assertEquals(
        found.type === "outline" ? found.shape : found.type,
        shape,
        `${shape} with seed ${seed}`,
      );
    }
  }
});

Deno.test("recognize: a scribble of a hundred thousand tiny zigzags is refused, not walked", () => {
  const huge = Array.from({ length: MAX_RECOGNIZED_POINTS + 5 }, (_, at) => ({
    x: at % 2 === 0 ? 0 : 300,
    y: at,
  }));
  assertEquals(recognizeStroke(huge).type, "none");
});
