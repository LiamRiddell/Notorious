/**
 * @module
 * A flipped shape (#163, ADR-0218), as the shapes plugin draws it: its mirrored outline fills the
 * same box, its text box is mirrored with its text the right way round, the outline the image
 * export paints is mirrored too, and a press hits the mirrored outline, never past the box.
 */
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { FALLBACK_THEME, type SceneBlock, type ShapePen } from "@notorious/canvas/plugin";
import { SHAPE_DRAWING, shapeFit } from "../src/shapeDrawing.ts";

/**
 * A 200 by 100 triangle at the origin, flipped as `fields` say.
 */
function triangle(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "Up",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: { ...NO_STYLE, shape: "triangle" },
    ...fields,
  };
}

/**
 * A pen that keeps the points of every polygon it is given, in order.
 */
function pointsPen(): { pen: ShapePen; points: number[][] } {
  const points: number[][] = [];
  const pen: ShapePen = {
    rect: () => pen,
    roundRect: () => pen,
    circle: () => pen,
    ellipse: () => pen,
    poly: (flat) => {
      for (let index = 0; index + 1 < flat.length; index += 2) {
        points.push([flat[index] ?? 0, flat[index + 1] ?? 0]);
      }
      return pen;
    },
    moveTo: (x, y) => (points.push([x, y]), pen),
    lineTo: (x, y) => (points.push([x, y]), pen),
    fill: () => pen,
    stroke: () => pen,
  };
  return { pen, points };
}

/**
 * The box round the points a flipped triangle's drawing gives, rounded.
 */
function boundsOf(flips: Partial<SceneBlock>): number[] {
  const drawn = pointsPen();
  SHAPE_DRAWING.drawShape(drawn.pen, triangle(flips), 100, FALLBACK_THEME, false);
  const xs = drawn.points.map((point) => point[0] ?? 0);
  const ys = drawn.points.map((point) => point[1] ?? 0);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top].map(Math.round);
}

Deno.test("shape flip: a flipped shape fills its outline in the same box", () => {
  const upright = boundsOf({});
  assert(upright[2] !== undefined && upright[2] > 0);
  for (const flips of [{ flipX: true }, { flipY: true }, { flipX: true, flipY: true }]) {
    assertEquals(boundsOf(flips), upright, JSON.stringify(flips));
  }
});

Deno.test("shape flip: a flipped shape's text sits in the mirrored text box, the right way round", () => {
  const upright = shapeFit(triangle(), FALLBACK_THEME);
  const down = shapeFit(triangle({ flipY: true }), FALLBACK_THEME);
  assertEquals(down.box.y, 100 - upright.box.y - upright.box.h);
  assertEquals([down.box.x, down.box.w, down.box.h], [upright.box.x, upright.box.w, upright.box.h]);
  assertEquals(down.fontSize, upright.fontSize, "the same size of text");
});

Deno.test("shape flip: a press hits the mirrored outline, never past the box", () => {
  const hits = SHAPE_DRAWING.hits;
  assert(hits !== undefined);
  // The triangle's apex is at the top middle upright: a top corner misses, a bottom corner hits.
  assert(!hits(triangle(), { x: 5, y: 5 }, 0));
  assert(hits(triangle(), { x: 5, y: 95 }, 0));
  assert(hits(triangle({ flipY: true }), { x: 5, y: 5 }, 0));
  assert(!hits(triangle({ flipY: true }), { x: 5, y: 95 }, 0));
  assert(!hits(triangle({ flipY: true }), { x: 250, y: 5 }, 0));
});

Deno.test("shape flip: the outline the image export paints is mirrored too", () => {
  const upright = pointsPen();
  SHAPE_DRAWING.drawShape(upright.pen, triangle(), 100, FALLBACK_THEME, false);
  const down = pointsPen();
  SHAPE_DRAWING.drawShape(down.pen, triangle({ flipY: true }), 100, FALLBACK_THEME, false);
  assert(upright.points.length > 0);
  const first = upright.points[0] ?? [];
  const mirrored = down.points[0] ?? [];
  assertEquals(mirrored, [first[0], 100 - (first[1] ?? 0)]);
});
