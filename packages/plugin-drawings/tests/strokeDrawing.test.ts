/**
 * @module
 * How the canvas draws a drawing (#167, ADR-0106): perfect-freehand's outline behind the canvas's
 * own `freehandOutline`, kept per stroke and size, filled in the drawing's ink at its tool's
 * opacity; a press hits it only near its line; and nothing it is handed (no points, broken
 * numbers, a width that is no size, a flood of points) breaks it. The drawings plugin hands the
 * drawing in (ADR-0390); `composition.test.ts` proves the composed page draws a drawing by it.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NO_STYLE, placedStroke } from "@notorious/model/blocks";
import {
  FALLBACK_THEME,
  type PenPaint,
  type PenStroke,
  rulesOf,
  type SceneBlock,
  type ShapePen,
  strokePaint,
} from "@notorious/canvas/plugin";
import { STROKE } from "../model.ts";
import { STROKE_DRAWING, strokeHits, strokeOutline } from "../src/strokeDrawing.ts";

/**
 * One call a recording pen was given.
 */
type PenCall = readonly [string, ...unknown[]];

/**
 * A pen that records each call it is given, as the GPU's Graphics would take them.
 */
function recordingPen(): { readonly pen: ShapePen; readonly calls: PenCall[] } {
  const calls: PenCall[] = [];
  const pen: ShapePen = {
    rect: (...values) => (calls.push(["rect", ...values]), pen),
    roundRect: (...values) => (calls.push(["roundRect", ...values]), pen),
    circle: (...values) => (calls.push(["circle", ...values]), pen),
    ellipse: (...values) => (calls.push(["ellipse", ...values]), pen),
    poly: (...values) => (calls.push(["poly", ...values]), pen),
    moveTo: (...values) => (calls.push(["moveTo", ...values]), pen),
    lineTo: (...values) => (calls.push(["lineTo", ...values]), pen),
    fill: (style: PenPaint) => (calls.push(["fill", style]), pen),
    stroke: (style: PenStroke) => (calls.push(["stroke", style]), pen),
  };
  return { pen, calls };
}

/**
 * A drawing of a level line 100 units long, 4 wide, in the box it was drawn in: from its corner to
 * half a width beyond its far side.
 */
function drawing(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "d1",
    kind: "stroke",
    x: 0,
    y: 0,
    w: 104,
    h: 12,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { pen: "pen", borderWidth: 4 },
    points: [2, 10, 0.5, 102, 10, 0.5],
    ...fields,
  };
}

Deno.test("stroke drawing: one filled outline in its ink, kept until its size changes", () => {
  const block = drawing();
  const card = recordingPen();
  STROKE_DRAWING.drawShape(card.pen, block, block.h, FALLBACK_THEME, false);
  assertEquals(card.calls.map(([action]) => action), ["poly", "fill"]);
  assertEquals(card.calls[1], ["fill", { color: FALLBACK_THEME.cardForeground, alpha: 1 }]);
  // The same points at the same size give the same outline, worked out once.
  assert(strokeOutline(block) === strokeOutline({ ...drawing(), points: block.points ?? [] }));
  assert(strokeOutline(block) !== strokeOutline({ ...block, w: 208, h: 24 }));
  // The theme's ink for auto, a palette color by name, and the highlighter at 35 percent.
  assertEquals(strokePaint(block, FALLBACK_THEME), {
    color: FALLBACK_THEME.cardForeground,
    alpha: 1,
  });
  const highlight = strokePaint({ style: { pen: "highlighter" } }, FALLBACK_THEME);
  assertEquals(highlight.alpha, 0.35);
  // A drawing with no points draws nothing, never a broken shape.
  const empty = recordingPen();
  STROKE_DRAWING.drawShape(
    empty.pen,
    (({ points: _p, ...rest }) => ({ ...rest, style: NO_STYLE }))(drawing()),
    24,
    FALLBACK_THEME,
    true,
  );
  assertEquals(empty.calls, []);
});

Deno.test("stroke drawing: a press hits only near the line, half its width and the reach", () => {
  const block = drawing();
  assert(strokeHits(block, { x: 50, y: 10 }, 0), "on the line");
  assert(strokeHits(block, { x: 50, y: 12 }, 0), "within half the width");
  assertFalse(strokeHits(block, { x: 50, y: 20 }, 0), "beside it");
  assert(strokeHits(block, { x: 50, y: 20 }, 8), "within the reach");
  assertFalse(strokeHits(block, { x: 50, y: 20 }, Number.NaN), "a reach that is no number");
  assertFalse(strokeHits(drawing({ points: [] }), { x: 50, y: 10 }, 4), "no points, no hit");
  assert(strokeHits(drawing({ w: 52, points: [50, 10, 0.5] }), { x: 51, y: 10 }, 0), "a dot");
  assertEquals(STROKE_DRAWING.addTool, { cursor: "crosshair" });
  assertEquals(STROKE_DRAWING.clickEdits, false);
  assertEquals(STROKE_DRAWING.textLook(block, FALLBACK_THEME), { title: null, body: null });
});

/**
 * A pen stroke placed on the board as the pen places one, 2 wide, from (140, 880) to (400, 960):
 * its box where the line was drawn and its points inside that box (#1954).
 */
function placedLine(): SceneBlock {
  const placed = placedStroke([
    { x: 140, y: 880, pressure: 0.5 },
    { x: 400, y: 960, pressure: 0.5 },
  ], 2);
  assert(placed !== null);
  return {
    ...drawing({ style: { pen: "pen", borderWidth: 2 } }),
    ...placed.box,
    points: [...placed.points],
  };
}

Deno.test("stroke drawing: a board point on a placed stroke's line hits it at every zoom (#1954)", () => {
  const block = placedLine();
  // The line's unit normal, to step off it by screen pixels.
  const length = Math.hypot(260, 80);
  const normal = { x: -80 / length, y: 260 / length };
  for (const zoom of [0.25, 1, 4]) {
    // The scene passes a board point and its 4 screen pixel reach in board units.
    const reach = 4 / zoom;
    const off = (pixels: number) => ({
      x: 270 + normal.x * pixels / zoom,
      y: 920 + normal.y * pixels / zoom,
    });
    assert(strokeHits(block, { x: 270, y: 920 }, reach), `the middle at ${zoom}`);
    assert(strokeHits(block, off(3), reach), `3 screen pixels off at ${zoom}`);
    assertFalse(strokeHits(block, off(20), reach), `20 screen pixels off at ${zoom}`);
    assertFalse(strokeHits(block, { x: 150, y: 950 }, reach), `inside its box, off the line`);
  }
});

Deno.test("hostile: a flood of points draws a bounded outline", () => {
  const points = Array.from({ length: 30_000 }, (_, at) => (at % 3 === 2 ? 0.5 : (at * 7) % 500));
  const outline = strokeOutline(drawing({ w: 520, h: 520, points }));
  assert(outline.length <= 400_000, `${outline.length} numbers`);
  assert(outline.every(Number.isFinite));
});

Deno.test("stroke drawing: its gesture rules are a card's, touched, kept to its proportions", () => {
  const rules = rulesOf(STROKE, STROKE_DRAWING);
  assertEquals(
    [rules.layer, rules.marquee, rules.minimumSize, rules.resize, rules.joinsFrames],
    [1, "touch", { w: 1, h: 1 }, "keep-ratio", true],
  );
  assertEquals([rules.clickEdits, rules.addDrag], [false, "ink"]);
  assertEquals(STROKE_DRAWING.kind, STROKE.kind);
  // On the minimap a pen drawing is the light outline of its box, drawn over the cards, never a
  // solid block of its ink (#4115).
  assertEquals(STROKE_DRAWING.mapLook(drawing(), FALLBACK_THEME), {
    color: FALLBACK_THEME.border,
    outline: true,
    over: true,
  });
  for (
    const style of [{ pen: "highlighter" as const }, { fill: "red" }, { fill: "__proto__" }, {}]
  ) {
    const look = STROKE_DRAWING.mapLook({ style: { ...style } }, FALLBACK_THEME);
    assertEquals([look.outline, look.over, look.color], [true, true, FALLBACK_THEME.border]);
  }
});

Deno.test("stroke drawing: its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418)", () => {
  assertEquals(STROKE_DRAWING.selectionOffset, "outset");
});

Deno.test("stroke drawing: a pen stroke turns about its middle, as the reference whiteboard turns one (#1818)", () => {
  assertEquals(STROKE.rotatable, true);
});

Deno.test("stroke drawing: the canvas follows the ink's own outline, kept, with the line outside it", () => {
  const ring = STROKE_DRAWING.outlineRing;
  assert(ring !== undefined);
  const block = drawing();
  const edge = ring(block);
  assert(edge !== null);
  assertEquals(edge.thin, true);
  // It is the line grown by half its width, not the ribbon the ink is filled from.
  assert(edge.points !== strokeOutline(block) && edge.points.length >= 12);
  assert(ring(block) === edge, "the same object each frame");
  // A new size is a new outline and a new ring.
  const wider = ring({ ...block, w: 208, h: 24 });
  assert(wider !== null && wider !== edge);
});

Deno.test("hostile: a stroke with no points, one point or broken numbers has no ring to follow", () => {
  const ring = STROKE_DRAWING.outlineRing;
  assert(ring !== undefined);
  assertEquals(ring(drawing({ points: [] })), null);
  assertEquals(ring({ ...drawing(), points: undefined }), null);
  assertEquals(
    ring(drawing({ points: [Number.NaN, 1, 0.5, Infinity, 2, 0.5] }))?.points.every(
      Number.isFinite,
    ) ?? true,
    true,
  );
});
