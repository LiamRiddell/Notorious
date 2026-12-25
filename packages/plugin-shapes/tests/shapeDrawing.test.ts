/**
 * @module
 * The shape's drawing (#49, ADR-0082), as the shapes plugin hands it to the canvas: no title, its text centered both ways in the sans,
 * edited by a click when selected, a new shape's size as its original size, a drawing for
 * every outline and every size that is no size, without throwing, and a BPMN symbol's glyph
 * stroked with its edge (#1251).
 */
import "#plugin-words";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { NO_STYLE, SHAPE_TYPES, shapeOutline } from "@notorious/model/blocks";
import {
  FALLBACK_THEME,
  type PenStroke,
  type SceneBlock,
  type ShapePen,
} from "@notorious/canvas/plugin";
import { BASIC_SHAPE_TYPES as BASIC_TYPES } from "../src/basicShapes.ts";
import { SHAPE_DRAWING, shapeFit, shapeInset, typicalSize } from "../src/shapeDrawing.ts";

/**
 * A pen that records each fill and stroke a drawing makes, in order, and how wide what it drew
 * is, its strokes' widths included, as the canvas's Graphics would measure it.
 */
function recordingPen(): { pen: ShapePen; actions: string[]; width(): number } {
  // Each shape the pen is given widens the reach by its left and right edges; a stroke then adds
  // half its width past the last edges drawn, as the canvas's bounds count a line's width.
  const actions: string[] = [];
  const xs: number[] = [];
  let lastLeft = 0;
  let lastRight = 0;
  const reach = (left: number, right: number) => {
    lastLeft = left;
    lastRight = right;
    xs.push(left, right);
  };
  const along = (points: readonly number[]) => {
    const across = points.filter((_value, index) => index % 2 === 0);
    if (across.length > 0) reach(Math.min(...across), Math.max(...across));
  };
  const pen: ShapePen = {
    rect: (x, _y, w) => (reach(x, x + w), pen),
    roundRect: (x, _y, w) => (reach(x, x + w), pen),
    circle: (x, _y, radius) => (reach(x - radius, x + radius), pen),
    ellipse: (x, _y, radiusX) => (reach(x - radiusX, x + radiusX), pen),
    poly: (points) => (along(points), pen),
    moveTo: (x) => (reach(x, x), pen),
    lineTo: (x) => (reach(x, x), pen),
    fill: () => (actions.push("fill"), pen),
    stroke: (style: PenStroke) => {
      actions.push("stroke");
      xs.push(lastLeft - style.width / 2, lastRight + style.width / 2);
      return pen;
    },
  };
  return {
    pen,
    actions,
    width: () => (xs.length === 0 ? 0 : Math.max(...xs) - Math.min(...xs)),
  };
}

/**
 * A shape with its defaults filled in.
 */
function shape(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "Decide",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("shape drawing: its text sits in the middle, with no title, and a click edits it", () => {
  const look = SHAPE_DRAWING.textLook(shape(), FALLBACK_THEME);
  assertEquals(look.title, null);
  assertEquals([look.body?.align, look.body?.verticalAlign], ["center", "middle"]);
  // Its type size is fitted to its text box with font size Auto (#68).
  assertEquals(look.body?.fontSize, shapeFit(shape(), FALLBACK_THEME).fontSize);
  assert(SHAPE_DRAWING.clickEdits);
  assertEquals(SHAPE_DRAWING.grip, null);
  assertEquals(SHAPE_DRAWING.originalSize(shape({ w: 9, h: Number.NaN })), { w: 120, h: 120 });
  // Its style's alignment and size win over its own.
  const left = SHAPE_DRAWING.textLook(
    shape({ style: { textAlign: "left", verticalAlign: "top", fontSize: 30 } }),
    FALLBACK_THEME,
  );
  assertEquals([left.body?.align, left.body?.verticalAlign, left.body?.fontSize], [
    "left",
    "top",
    30,
  ]);
});

Deno.test("shape drawing: every outline draws near and far, and no size throws", () => {
  for (const outline of SHAPE_TYPES) {
    for (const far of [false, true]) {
      const card = recordingPen();
      const drawn = shape({ style: { shape: outline } });
      SHAPE_DRAWING.drawShape(card.pen, drawn, 200, FALLBACK_THEME, far);
      assert(card.width() > 0, `${outline} far ${far}`);
    }
  }
  for (const side of NUMERIC_EDGES) {
    const card = recordingPen();
    SHAPE_DRAWING.drawShape(card.pen, shape({ w: side, h: side }), side, FALLBACK_THEME, false);
  }
});

/**
 * The actions a shape's drawing makes, in order.
 */
function actions(block: SceneBlock, far = false): string[] {
  const card = recordingPen();
  SHAPE_DRAWING.drawShape(card.pen, block, block.h, FALLBACK_THEME, far);
  return card.actions;
}

Deno.test("shape drawing: each outline is filled and stroked; a brace is a line, a can has its rim", () => {
  assertEquals(actions(shape({ style: { shape: "rhombus" } })), ["fill", "stroke"]);
  assertEquals(actions(shape({ style: { shape: "left_brace" } })), ["stroke"]);
  assertEquals(actions(shape({ style: { shape: "can" } })), ["fill", "stroke", "stroke"]);
  // Far out the outline is only filled, a brace still a line.
  assertEquals(actions(shape({ style: { shape: "star" } }), true), ["fill"]);
  assertEquals(actions(shape({ style: { shape: "right_brace" } }), true), ["stroke"]);
  // No fill and no border draw nothing; a dashed border is one stroke of its dashes.
  assertEquals(actions(shape({ style: { shape: "circle", fill: "none", border: "none" } })), []);
  assertEquals(actions(shape({ style: { shape: "circle", borderStyle: "dashed" } })), [
    "fill",
    "stroke",
  ]);
  assertEquals(actions(shape({ style: { shape: "circle", borderStyle: "dotted" } })), [
    "fill",
    "fill",
  ]);
});

Deno.test("shape drawing: a BPMN symbol strokes its edge and each line of its glyph (#1251)", () => {
  // The picture export paints each kind's drawing, so a symbol's glyph is in it too.
  const symbols = SHAPE_TYPES.filter((name) => name.startsWith("bpmn_")).slice(12);
  assertEquals(symbols.length, 38);
  for (const name of symbols) {
    const lines = shapeOutline(name, 200, 200).details.length;
    const made = actions(shape({ style: { shape: name } }));
    assertEquals(made, ["fill", ...Array<string>(lines + 1).fill("stroke")], name);
  }
  // A thrown trigger is drawn solid: an end event draws more lines than the start on the same.
  const thrown = actions(shape({ style: { shape: "bpmn_end_event_error" } })).length;
  const caught = actions(shape({ style: { shape: "bpmn_start_event_error" } })).length;
  assert(thrown > caught, `${thrown} > ${caught}`);
  // Far out it is only filled, like every closed outline, and no border draws only the fill.
  assertEquals(actions(shape({ style: { shape: "bpmn_task_user" } }), true), ["fill"]);
  assertEquals(actions(shape({ style: { shape: "bpmn_gateway_complex", border: "none" } })), [
    "fill",
  ]);
});

Deno.test("shape drawing: the drawn outline follows the outline, not the box", () => {
  const card = recordingPen();
  const rhombus = shape({ style: { shape: "rhombus" } });
  SHAPE_DRAWING.drawShape(card.pen, rhombus, 200, FALLBACK_THEME, false);
  // The rhombus's corners touch the middle of each side, so its bounds are the box (and the line).
  assert(card.width() >= 200 && card.width() <= 204, String(card.width()));
});

Deno.test("shape drawing: the text sits in the outline's text box", () => {
  const circle = SHAPE_DRAWING.textLook(shape({ style: { shape: "circle" } }), FALLBACK_THEME);
  const box = circle.box;
  assert(box !== undefined);
  assert(box.x > 20 && box.y > 20 && box.w < 150, JSON.stringify(box));
  const rectangle = SHAPE_DRAWING.textLook(shape(), FALLBACK_THEME).box;
  assertEquals(rectangle, { x: 0, y: 0, w: 200, h: 200 });
});

Deno.test("shape drawing: a press in an oval's corner misses it, inside or on the edge hits", () => {
  const hits = SHAPE_DRAWING.hits;
  assert(hits !== undefined);
  const oval = shape({ x: 100, y: 100, style: { shape: "circle" } });
  assert(!hits(oval, { x: 103, y: 103 }, 4), "the empty corner");
  assert(hits(oval, { x: 200, y: 200 }, 4), "the middle");
  assert(hits(oval, { x: 101, y: 200 }, 4), "on the left edge");
  assert(!hits(oval, { x: 103, y: 103 }, Number.NaN), "a reach that is no number");
  assert(hits(shape({ x: 100, y: 100 }), { x: 101, y: 101 }, 4), "a rectangle's corner");
});

Deno.test("shape fit: short text is larger than long text, and Auto follows the shape's size", () => {
  const box = { w: 200, h: 100 };
  const short = shapeFit(shape({ ...box, text: "Hi" }), FALLBACK_THEME);
  const words = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ");
  const long = shapeFit(shape({ ...box, text: words }), FALLBACK_THEME);
  assert(short.fontSize > long.fontSize, `${short.fontSize} > ${long.fontSize}`);
  assert(short.fits);
  const smaller = shapeFit(shape({ w: 100, h: 50, text: "Hi" }), FALLBACK_THEME);
  assert(smaller.fontSize < short.fontSize, "shrinking the shape shrinks Auto's size");
  // A size set stays when the shape shrinks; the text is clipped instead.
  const fixed = { fontSize: 14 };
  const kept = shapeFit(shape({ w: 40, h: 30, text: words, style: fixed }), FALLBACK_THEME);
  assertEquals([kept.fontSize, kept.fits], [14, false]);
  // The text box is the outline's: a circle's text sits inside it.
  const circle = shapeFit(shape({ text: "Hi", style: { shape: "circle" } }), FALLBACK_THEME);
  assert(circle.box.x > 20 && circle.box.w < 150, JSON.stringify(circle.box));
});

Deno.test("hostile: empty, one long word, 6,000 characters and no room all fit without throwing", () => {
  const cases = [
    shape({ text: "" }),
    shape({ text: "x".repeat(400) }),
    shape({ text: "word ".repeat(1200) }),
    shape({ text: "Hi", w: 0, h: 0 }),
    shape({ text: "Hi", w: Number.NaN, h: Number.POSITIVE_INFINITY }),
    shape({ text: "שלום <script>alert(1)</script>" }),
  ];
  for (const each of cases) {
    const fit = shapeFit(each, FALLBACK_THEME);
    assert(Number.isFinite(fit.fontSize) && fit.fontSize > 0, each.text.slice(0, 20));
    assert(Number.isFinite(fit.lineHeight), each.text.slice(0, 20));
  }
  assertEquals(shapeInset(200, 100), 8);
  assertEquals(shapeInset(12, 60), 2);
  assertEquals(shapeInset(Number.NaN, 10), 0);
});

/**
 * The box a drawing's strokes reach, each line's half width past its points, and its fills.
 */
function reachOf(block: SceneBlock): { x0: number; y0: number; x1: number; y1: number } {
  // The points of the path being drawn are kept until it is filled or stroked; a stroke widens the
  // box by half its line past each point, a fill by the points alone.
  const extent = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let points: number[][] = [];
  const keep = (half: number) => {
    for (const [x = 0, y = 0] of points) {
      extent.x0 = Math.min(extent.x0, x - half);
      extent.y0 = Math.min(extent.y0, y - half);
      extent.x1 = Math.max(extent.x1, x + half);
      extent.y1 = Math.max(extent.y1, y + half);
    }
    points = [];
  };
  const pen: ShapePen = {
    rect: (x, y, w, h) => (points.push([x, y], [x + w, y + h]), pen),
    roundRect: (x, y, w, h) => (points.push([x, y], [x + w, y + h]), pen),
    circle: (
      x,
      y,
      radius,
    ) => (points.push([x - radius, y - radius], [x + radius, y + radius]), pen),
    ellipse: (x, y, rx, ry) => (points.push([x - rx, y - ry], [x + rx, y + ry]), pen),
    poly: (flat) => {
      for (let index = 0; index + 1 < flat.length; index += 2) {
        points.push([flat[index] ?? 0, flat[index + 1] ?? 0]);
      }
      return pen;
    },
    moveTo: (x, y) => (points.push([x, y]), pen),
    lineTo: (x, y) => (points.push([x, y]), pen),
    fill: () => (keep(0), pen),
    stroke: (style: PenStroke) => (keep(style.width / 2), pen),
  };
  SHAPE_DRAWING.drawShape(pen, block, block.h, FALLBACK_THEME, false);
  return extent;
}

Deno.test("shape drawing: every border style at every width stays inside the shape", () => {
  for (const borderStyle of ["solid", "dashed", "dotted"] as const) {
    for (const borderWidth of [1, 2, 3, 4, 6, 8, 12, 16, 24]) {
      const style = { border: "red", borderStyle, borderWidth };
      const extent = reachOf(shape({ w: 240, h: 160, style }));
      const what = `${borderStyle} ${borderWidth}: ${JSON.stringify(extent)}`;
      assert(extent.x0 >= -0.01 && extent.y0 >= -0.01, what);
      assert(extent.x1 <= 240.01 && extent.y1 <= 160.01, what);
    }
  }
});

Deno.test("shape drawing: the minimap draws it in its fill, or its own color, never the card's", () => {
  const filled = SHAPE_DRAWING.mapLook?.(shape({ style: { fill: "#123456" } }), FALLBACK_THEME);
  assertEquals(filled?.color, 0x123456);
  const plain = SHAPE_DRAWING.mapLook?.(shape(), FALLBACK_THEME);
  assert(plain !== undefined && plain.color !== FALLBACK_THEME.card);
  assert(Number.isFinite(plain.color));
});

Deno.test("shape drawing: its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418)", () => {
  assertEquals(SHAPE_DRAWING.selectionOffset, "outset");
});

Deno.test("shape drawing: text with no face of its own is measured in the canvas face, Noto Sans", () => {
  const measured: string[] = [];
  const measure = (family: string) => {
    measured.push(family);
    return () => 8;
  };
  shapeFit(shape({ text: "Did it work?" }), FALLBACK_THEME, measure);
  // ADR-0415: board text that names no face draws in font-canvas, never the chrome's Bricolage.
  assertEquals(measured.at(-1), FALLBACK_THEME.fontCanvas);
  assert(measured.at(-1) !== FALLBACK_THEME.fontSans, "never the sans id older boards stored");
  // A shape that names a face is measured in that face.
  shapeFit(shape({ text: "Hi", style: { fontFamily: "mono" } }), FALLBACK_THEME, measure);
  assertEquals(measured.at(-1), FALLBACK_THEME.fontMono);
});

/**
 * The words a label holds, split where a person would: at whitespace.
 */
function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((word) => word !== "");
}

/**
 * Whether no line of `fit` ends inside a word: each line's end is the end of the text or sits
 * before whitespace, or the line ends where the next begins at whitespace.
 */
function breaksNoWord(fit: ReturnType<typeof shapeFit>): boolean {
  const text = fit.text;
  const pieces = fit.lines.map((line) => text.slice(line.start, line.end));
  return wordsOf(pieces.join(" ")).join(" ") === wordsOf(text).join(" ");
}

Deno.test("shape fit: Auto sets one size for one box and outline, whatever the one word", () => {
  for (const type of BASIC_TYPES) {
    const style = { shape: type };
    const sizes = ["Circle", "Rhombus", "Hi", "Plan", ""].map((text) =>
      shapeFit(shape({ text, style }), FALLBACK_THEME).fontSize
    );
    assertEquals(new Set(sizes).size, 1, `${type}: ${sizes}`);
  }
});

Deno.test("shape fit: Auto shrinks only the shape whose text does not fit at that size", () => {
  const plain = shapeFit(shape({ text: "Hi" }), FALLBACK_THEME).fontSize;
  const long = shapeFit(shape({ text: "word ".repeat(80) }), FALLBACK_THEME);
  assert(long.fontSize < plain, `${long.fontSize} < ${plain}`);
  // A label that fits at the shared size keeps it.
  assertEquals(shapeFit(shape({ text: "A longer label here" }), FALLBACK_THEME).fontSize, plain);
});

Deno.test("shape fit: no basic outline breaks a word of 'Two words' or 'A longer label here'", () => {
  for (const type of BASIC_TYPES) {
    for (const text of ["Two words", "A longer label here"]) {
      const fit = shapeFit(shape({ text, style: { shape: type } }), FALLBACK_THEME);
      assert(fit.fits, `${type}: ${text} fits`);
      assert(breaksNoWord(fit), `${type}: ${text} keeps its words whole`);
    }
  }
});

Deno.test("shape fit: a word wider than the box shrinks the text, and breaks only at the smallest size", () => {
  const word = "Internationalization";
  const fit = shapeFit(shape({ w: 120, h: 120, text: word }), FALLBACK_THEME);
  assert(breaksNoWord(fit) || fit.fontSize === 10, `${fit.fontSize}`);
  const plain = shapeFit(shape({ w: 120, h: 120, text: "Hi" }), FALLBACK_THEME).fontSize;
  assert(fit.fontSize < plain, "the long word shrinks the text");
  assertEquals(shapeFit(shape({ w: 40, h: 40, text: word }), FALLBACK_THEME).fontSize, 10);
});

Deno.test("shape fit: emoji, right to left text and 6,000 characters fit and keep one size per box", () => {
  for (
    const text of [
      "\u{1F600} \u{1F680}",
      "\u05E9\u05DC\u05D5\u05DD \u05E2\u05D5\u05DC\u05DD",
      "a ".repeat(3000),
    ]
  ) {
    const fit = shapeFit(shape({ text }), FALLBACK_THEME);
    assert(
      Number.isFinite(fit.fontSize) && fit.fontSize > 0 && fit.lines.length > 0,
      text.slice(0, 8),
    );
  }
  assertEquals(typicalSize({ w: Number.NaN, h: 10 }, { leading: 1.4, titleEnd: 0 }, () => 1), 10);
});

Deno.test("shape fit: the rhombus's text box is 60 percent of its width, and a triangle's sits on its base", () => {
  const rhombus = shapeFit(shape({ style: { shape: "rhombus" } }), FALLBACK_THEME).box;
  assertEquals([Math.round(rhombus.w), Math.round(rhombus.h)], [120, 100]);
  const triangle = shapeFit(shape({ style: { shape: "triangle" } }), FALLBACK_THEME).box;
  assertEquals(Math.round(triangle.y + triangle.h), 200);
});

Deno.test("shape drawing: an oval, a rhombus and a triangle hand the canvas their true edge, a rectangle does not", () => {
  const ring = SHAPE_DRAWING.outlineRing;
  assert(ring !== undefined);
  for (const outline of ["circle", "rhombus", "triangle", "round_rectangle", "hexagon"] as const) {
    const block = shape({ w: 300, h: 200, style: { shape: outline } });
    const edge = ring(block);
    assert(edge !== null, outline);
    assert(edge.points.length >= 6 && edge.points.length % 2 === 0, outline);
    assertEquals(edge.thin, false);
    // Every point lies in the block's own box, 0 to its width and 0 to its height.
    for (let at = 0; at < edge.points.length; at += 2) {
      const x = edge.points[at] ?? Number.NaN;
      const y = edge.points[at + 1] ?? Number.NaN;
      assert(x >= -0.001 && x <= 300.001 && y >= -0.001 && y <= 200.001, `${outline} ${x},${y}`);
    }
    // The same block at the same size gives the same object, so a frame allocates nothing.
    assert(ring(block) === edge, outline);
  }
  assertEquals(ring(shape({ style: { shape: "rectangle" } })), null);
  assertEquals(ring(shape()), null);
});

Deno.test("shape drawing: the edge follows the flip and the size, and an open outline has none", () => {
  const ring = SHAPE_DRAWING.outlineRing;
  assert(ring !== undefined);
  const upright = ring(shape({ w: 300, h: 200, style: { shape: "parallelogram" } }));
  const flipped = ring(shape({ w: 300, h: 200, flipX: true, style: { shape: "parallelogram" } }));
  const wider = ring(shape({ w: 600, h: 200, style: { shape: "parallelogram" } }));
  assert(upright !== null && flipped !== null && wider !== null);
  assert(upright !== flipped && upright !== wider);
  assertEquals(Math.max(...wider.points.filter((_, at) => at % 2 === 0)), 600);
  // A brace is an open stroke: no inside to follow.
  assertEquals(ring(shape({ style: { shape: "left_brace" } })), null);
  assertEquals(ring(shape({ style: { shape: "right_brace" } })), null);
});

Deno.test("shape drawing: an oval, a rhombus, a triangle and a star each have an edge that is not their box (#1825)", () => {
  const ring = SHAPE_DRAWING.outlineRing;
  assert(ring !== undefined);
  const corners = [[0, 0], [300, 0], [300, 200], [0, 200]];
  for (const outline of ["circle", "rhombus", "triangle", "star"] as const) {
    const edge = ring(shape({ w: 300, h: 200, style: { shape: outline } }));
    assert(edge !== null, outline);
    // A box's edge passes through its four corners; at least two of them are off this edge.
    const met = corners.filter(([x, y]) => {
      for (let at = 0; at < edge.points.length; at += 2) {
        if (edge.points[at] === x && edge.points[at + 1] === y) return true;
      }
      return false;
    });
    assert(met.length <= 2, `${outline} meets ${met.length} corners of its box`);
  }
});

Deno.test("shape drawing: a zoomed out oval is filled with every point of its edge (#1825)", () => {
  const block = shape({ w: 1000, h: 1000, style: { shape: "circle" } });
  const drawn: (readonly number[])[] = [];
  const { pen } = recordingPen();
  const keeping: ShapePen = { ...pen, poly: (points) => (drawn.push(points), pen) };
  SHAPE_DRAWING.drawShape(keeping, block, 1000, FALLBACK_THEME, false);
  assertEquals(drawn[0], SHAPE_DRAWING.outlineRing?.(block)?.points);
});

Deno.test("shape drawing: a stored can, a library outline, hands the canvas its curved edge (#1825)", () => {
  const ring = SHAPE_DRAWING.outlineRing;
  assert(ring !== undefined);
  // The library outlines are held back from the menu, but a board that stores one still draws it.
  const block = shape({ w: 300, h: 200, style: { shape: "can" } });
  const edge = ring(block);
  assert(edge !== null);
  assertEquals(edge.thin, false);
  assert(edge.points.length >= 6 && edge.points.length % 2 === 0);
  const across = edge.points.filter((_, at) => at % 2 === 0);
  const down = edge.points.filter((_, at) => at % 2 === 1);
  // The rims bulge to the top and the bottom of the box, and the sides reach its left and right.
  assertAlmostEquals(Math.min(...down), 0, 0.001);
  assertAlmostEquals(Math.max(...down), 200, 0.001);
  assertAlmostEquals(Math.min(...across), 0, 0.001);
  assertAlmostEquals(Math.max(...across), 300, 0.001);
  // A rim is a curve of many points, not the two corners a box would have.
  assert(edge.points.length / 2 > 16);
  assert(ring(block) === edge);
});

Deno.test("hostile: a style that names an outline like an inherited property draws a box line", () => {
  const ring = SHAPE_DRAWING.outlineRing;
  assert(ring !== undefined);
  for (const word of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const style: SceneBlock["style"] = JSON.parse(JSON.stringify({ shape: word }));
    assertEquals(ring(shape({ style })), null, word);
  }
});
