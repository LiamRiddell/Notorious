/**
 * @module
 * A pointed block's skeleton on the canvas (#1670): a block whose content lives in its own document
 * draws the skeleton's rows under its header band at the middle and far levels, in the skeleton
 * color, after its shape; a block with no pointer, or a collapsed one, draws only its shape.
 * Hostile: boxes that are no size, a huge box (cut to the most rows), and the forced colors theme.
 */
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { skeletonBars } from "@notorious/ui/skeleton";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import type { PenPaint, ShapePen } from "../src/blocks/drawing.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import {
  drawNodeBars,
  drawPointedBars,
  drawShapeWithSkeleton,
  MOST_POINTED_ROWS,
  POINTED_HEADER,
} from "../src/pointedBars.ts";

/**
 * A block 320 by 240, pointing at a document unless `pointed` is false.
 */
function block(pointed = true, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    title: "Trip",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(pointed ? { content: { asset: "01JB8Q00000000000000000DOC" } } : {}),
    ...fields,
  };
}

/**
 * A pen that records each call.
 */
function recordingPen(): { readonly pen: ShapePen; readonly calls: string[] } {
  const calls: string[] = [];
  const pen: ShapePen = {
    rect: (...args) => (calls.push(`rect ${args.join(" ")}`), pen),
    roundRect: (...args) => (calls.push(`roundRect ${args.join(" ")}`), pen),
    circle: (...args) => (calls.push(`circle ${args.join(" ")}`), pen),
    ellipse: (...args) => (calls.push(`ellipse ${args.join(" ")}`), pen),
    poly: (points) => (calls.push(`poly ${points.length / 2}`), pen),
    moveTo: (...args) => (calls.push(`moveTo ${args.join(" ")}`), pen),
    lineTo: (...args) => (calls.push(`lineTo ${args.join(" ")}`), pen),
    fill: (style: PenPaint) => (calls.push(`fill ${style.color}`), pen),
    stroke: () => (calls.push("stroke"), pen),
  };
  return { pen, calls };
}

Deno.test("pointed bars: the kit's rows under the header band, in the skeleton color", () => {
  const { pen, calls } = recordingPen();
  const theme = { ...FALLBACK_THEME, skeleton: 0xececea };
  const drawn = drawPointedBars(pen, block(), 240, theme);
  const body = 240 - POINTED_HEADER;
  const expected = skeletonBars({
    shape: "rows",
    width: 320,
    height: body,
    count: Math.floor(body / 32),
  });
  assertEquals(drawn, expected.length);
  assert(drawn > 0);
  assertEquals(
    calls[0],
    `rect ${expected[0]?.x} ${POINTED_HEADER + (expected[0]?.y ?? 0)} ${expected[0]?.width} ${
      expected[0]?.height
    }`,
  );
  assertEquals(calls.at(-1), `fill ${0xececea}`);
});

Deno.test("pointed bars: drawn after the shape, middle and far, and never for a plain block", () => {
  for (const far of [false, true]) {
    const { pen, calls } = recordingPen();
    drawShapeWithSkeleton(drawingOf("note"), pen, block(), 240, FALLBACK_THEME, far);
    const shape = recordingPen();
    drawingOf("note").drawShape(shape.pen, block(), 240, FALLBACK_THEME, far);
    assertEquals(calls.slice(0, shape.calls.length), shape.calls, "the shape first");
    assert(calls.length > shape.calls.length, "then the bars");
  }
  const plain = recordingPen();
  drawShapeWithSkeleton(drawingOf("note"), plain.pen, block(false), 240, FALLBACK_THEME, false);
  const shapeOnly = recordingPen();
  drawingOf("note").drawShape(shapeOnly.pen, block(false), 240, FALLBACK_THEME, false);
  assertEquals(plain.calls, shapeOnly.calls);
});

Deno.test("pointed bars: a collapsed block and a box of no size draw none", () => {
  const { pen, calls } = recordingPen();
  assertEquals(drawPointedBars(pen, block(true, { collapsed: true }), 240, FALLBACK_THEME), 0);
  for (const size of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(drawPointedBars(pen, block(true, { w: size }), size, FALLBACK_THEME), 0);
  }
  assertEquals(calls, []);
});

Deno.test("pointed bars: a huge box draws at most the most rows, inside the box", () => {
  const { pen } = recordingPen();
  const drawn = drawPointedBars(pen, block(true, { h: 1e6 }), 1e6, FALLBACK_THEME);
  assert(drawn <= MOST_POINTED_ROWS && drawn > 0);
});

Deno.test("pointed bars: without a skeleton color the border's is used", () => {
  const { pen, calls } = recordingPen();
  const { skeleton: _left, ...theme } = { ...FALLBACK_THEME, skeleton: 1 };
  drawPointedBars(pen, block(), 240, theme);
  assertEquals(calls.at(-1), `fill ${FALLBACK_THEME.border}`);
});

Deno.test("pointed bars: a map's pills are the kit's, round, in the skeleton color (#1904)", () => {
  const { pen, calls } = recordingPen();
  const theme = { ...FALLBACK_THEME, skeleton: 0xececea };
  const drawn = drawNodeBars(pen, 480, 320, theme, 6);
  const expected = skeletonBars({ shape: "nodes", width: 480, height: 320, count: 6 });
  assertEquals(drawn, expected.length);
  assert(drawn > 0);
  assertEquals(calls.filter((call) => call.startsWith("roundRect")).length, drawn);
  assertEquals(calls.at(-1), `fill ${0xececea}`);
});

Deno.test("pointed bars: pills for a box of no room, no size or no count draw none (adversarial)", () => {
  const { pen, calls } = recordingPen();
  for (const size of [0, 4, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(drawNodeBars(pen, size, size, FALLBACK_THEME, 6), 0, String(size));
  }
  for (const count of [0, -1, Number.NaN]) {
    assertEquals(drawNodeBars(pen, 480, 320, FALLBACK_THEME, count), 0, String(count));
  }
  assertEquals(calls, []);
  // A huge count is cut to what the box holds, never past the kit's most bars.
  assert(drawNodeBars(pen, 480, 320, FALLBACK_THEME, 1e9) <= 400);
});
