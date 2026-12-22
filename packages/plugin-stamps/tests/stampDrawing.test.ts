/**
 * @module
 * How the canvas draws a stamp (#1310, ADR-0330): far out a disc in its tone; nearer, an emoji
 * stamp's emoji on the card's color ringed in its tone and a label stamp's label in white on its
 * tone, centered; solid fills and strokes only; the same in an image of the board; a press hits its
 * disc and not the corners of its box; a click never edits it. The page composed with the plugin
 * draws a stamp by this drawing (ADR-0364 addendum). Hostile: a name no build knows, prototype
 * words, sizes that are not sizes, 10,000 stamps.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { STAMPS } from "@notorious/model/blocks";
import { STAMP, STAMP_FACES } from "../model.ts";
import {
  FALLBACK_THEME,
  type ImageContext,
  paintBlock,
  type PenPaint,
  type PenStroke,
  rulesOf,
  type SceneBlock,
  type ShapePen,
} from "@notorious/canvas/plugin";
import { composePage } from "@notorious/app/page";
import { STAMPS_PAGE } from "../module.ts";
import {
  markSize,
  STAMP_DRAWING,
  stampDiameter,
  stampHits,
  stampRing,
} from "../src/stampDrawing.ts";

// The image export paints a block by its kind's drawing, which the plugin hands in here.
composePage([STAMPS_PAGE]);

/**
 * A stamp of `stamp` at the origin, 48 units square, with `fields` over it.
 */
function stampBlock(stamp: unknown, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "stamp",
    x: 0,
    y: 0,
    w: 48,
    h: 48,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: JSON.parse(JSON.stringify({ stamp })),
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * One call a pen was given: its name and what it painted with.
 */
type PenCall = readonly [string, ...unknown[]];

/**
 * A pen that records what it is asked to draw, as the GPU's would take it.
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
 * A tone as the GPU takes it.
 */
function tone(name: keyof typeof STAMP_FACES): number {
  return Number.parseInt(STAMP_FACES[name].tone.slice(1), 16);
}

Deno.test("stamp drawing: far out a disc in its stamp's tone", () => {
  const { pen, calls } = recordingPen();
  STAMP_DRAWING.drawShape(pen, stampBlock("heart"), 48, FALLBACK_THEME, true);
  assertEquals(calls, [["circle", 24, 24, 24], ["fill", { color: tone("heart"), alpha: 1 }]]);
  assertEquals(STAMP_DRAWING.kind, "stamp");
  assertEquals(STAMP_DRAWING.mapLook(stampBlock("check"), FALLBACK_THEME), {
    color: tone("check"),
    outline: false,
  });
});

Deno.test("stamp drawing: an emoji on the card's color in a ring of its tone", () => {
  const { pen, calls } = recordingPen();
  STAMP_DRAWING.drawShape(pen, stampBlock("thumbs_up"), 48, FALLBACK_THEME, false);
  assertEquals(calls, [
    ["circle", 24, 24, 24],
    ["fill", { color: FALLBACK_THEME.card, alpha: 1 }],
    ["circle", 24, 24, 22],
    ["stroke", { width: 4, color: tone("thumbs_up"), alpha: 1 }],
  ]);
  const title = STAMP_DRAWING.textLook(stampBlock("thumbs_up"), FALLBACK_THEME).title;
  assertEquals(title?.text, STAMP_FACES.thumbs_up.emoji);
  assertEquals([title?.align, title?.fontSize, title?.fill], [
    "center",
    26.88,
    FALLBACK_THEME.cardForeground,
  ]);
});

Deno.test("stamp drawing: a label in white on a disc of its tone", () => {
  const { pen, calls } = recordingPen();
  STAMP_DRAWING.drawShape(pen, stampBlock("number_4"), 48, FALLBACK_THEME, false);
  assertEquals(calls, [["circle", 24, 24, 24], ["fill", { color: tone("number_4"), alpha: 1 }]]);
  const title = STAMP_DRAWING.textLook(stampBlock("plus_one"), FALLBACK_THEME).title;
  assertEquals([title?.text, title?.fill, title?.fontSize], ["+1", 0xffffff, 21.12]);
  // Its middle sits at the disc's: the line box is about 1.2 of the size tall.
  assertEquals(title?.y, Math.round((24 - 21.12 * 0.6) * 100) / 100);
});

Deno.test("hostile: a stamp no build knows is drawn as the default, never a property", () => {
  for (const name of ["unicorn", "HEART", String.fromCodePoint(0x2764), ...PROTOTYPE_WORDS]) {
    const title = STAMP_DRAWING.textLook(stampBlock(name), FALLBACK_THEME).title;
    assertEquals(title?.text, STAMP_FACES.thumbs_up.emoji, name);
  }
});

Deno.test("hostile: sizes that are not sizes draw nothing and throw nothing", () => {
  for (const side of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
    const { pen, calls } = recordingPen();
    STAMP_DRAWING.drawShape(
      pen,
      stampBlock("star", { w: side, h: side }),
      side,
      FALLBACK_THEME,
      false,
    );
    assertEquals(calls, [], String(side));
    assertEquals(STAMP_DRAWING.textLook(stampBlock("star", { w: side, h: side }), FALLBACK_THEME), {
      title: null,
      body: null,
    });
    assertEquals(stampDiameter(side, 48), 0);
    assertEquals(stampRing(side), 0);
    assertEquals(markSize(STAMP_FACES.star, side), 0);
  }
  // A stamp an agent stretched out of square still draws round, at its shorter side.
  assertEquals(stampDiameter(120, 48), 48);
});

Deno.test("stamp drawing: a press hits its disc, not the corners of its box", () => {
  const block = stampBlock("heart", { x: 100, y: 100 });
  assert(stampHits(block, { x: 124, y: 124 }, 0));
  assert(stampHits(block, { x: 124, y: 101 }, 0));
  assertFalse(stampHits(block, { x: 101, y: 101 }, 0));
  // Within reach of the edge, a corner press still takes it.
  assert(stampHits(block, { x: 105, y: 105 }, 4));
  assertFalse(stampHits(block, { x: Number.NaN, y: 124 }, 0));
  // A reach that is no number is none.
  assert(stampHits(block, { x: 124, y: 124 }, Number.NaN));
  assertFalse(stampHits(block, { x: 101, y: 101 }, Number.NaN));
});

Deno.test("stamp drawing: an image of the board paints the same disc and mark", () => {
  // A 2D context that records each call, as text, then one heart painted into it.
  const calls: string[] = [];
  const record = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.map((value) => String(value)).join(",")})`);
  const context: ImageContext = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    beginPath: record("beginPath"),
    closePath: record("closePath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    quadraticCurveTo: record("quadraticCurveTo"),
    bezierCurveTo: record("bezierCurveTo"),
    rect: record("rect"),
    roundRect: record("roundRect"),
    arc: record("arc"),
    ellipse: record("ellipse"),
    fill: record("fill"),
    stroke: record("stroke"),
    fillRect: record("fillRect"),
    fillText: record("fillText"),
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: record("save"),
    restore: record("restore"),
    translate: record("translate"),
    rotate: record("rotate"),
    scale: record("scale"),
    clip: record("clip"),
  };
  // The disc is an arc about the middle, and the emoji is written at the middle across.
  paintBlock(context, stampBlock("heart"), FALLBACK_THEME);
  assert(calls.some((call) => call.startsWith("arc(24,24,24")), calls.join(" "));
  assert(
    calls.some((call) => call.startsWith(`fillText(${STAMP_FACES.heart.emoji},24,`)),
    calls.join(" "),
  );
});

Deno.test("stamp drawing: a click never edits it, and it keeps its proportions", () => {
  const rules = rulesOf(STAMP, STAMP_DRAWING);
  assertEquals([rules.addDrag, rules.resize, rules.rotatable, rules.clickEdits], [
    null,
    "keep-ratio",
    false,
    false,
  ]);
  // A card, hit wherever its disc is drawn, that a marquee selects by touching and frames take in.
  assertEquals(
    [rules.layer, rules.marquee, rules.minimumSize, rules.joinsFrames],
    [1, "touch", { w: 16, h: 16 }, true],
  );
});

Deno.test("stamp drawing: 10,000 stamps' looks are worked out well inside a frame", () => {
  const blocks = Array.from(
    { length: 10_000 },
    (_, index) => stampBlock(STAMPS[index % STAMPS.length], { id: `s${index}`, x: index * 60 }),
  );
  const { pen } = recordingPen();
  const started = performance.now();
  for (const block of blocks) {
    STAMP_DRAWING.drawShape(pen, block, block.h, FALLBACK_THEME, false);
    STAMP_DRAWING.textLook(block, FALLBACK_THEME);
  }
  const elapsed = performance.now() - started;
  // Each stamp is drawn once, when it changes, never per frame; even all at once is quick.
  assertFasterThan(elapsed, 500, `${elapsed} ms for 10,000 stamps`);
});
