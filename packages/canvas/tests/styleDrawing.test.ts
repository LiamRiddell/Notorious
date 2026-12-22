/**
 * @module
 * Tests of block styles as the canvas draws them (#213, ADR-0056): a block with no style is
 * drawn exactly as before styles; a fill, a border and its dash, the text's color, typeface, size
 * and alignment are drawn as the style says, a palette name in the theme's value and a custom
 * color as stored; a style the bridge got wrong draws as the kind's own; dashed and dotted
 * borders are kept per size and style; and equal styles share one object, so an unchanged block
 * is never drawn again.
 */
import { STICKY, stickyPaperColor, WASH_BANDS } from "#sticky-drawing";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { Graphics } from "pixi.js";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  fontStack,
  NO_STYLE,
  NOTE,
  STICKY_COLORS,
  STICKY_PAPER_LIGHT,
} from "@notorious/model/blocks";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { linePlacement } from "../src/blockSprite/lineLayout.ts";
import { sameDrawing, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { borderMarks, MAX_BORDER_MARKS } from "../src/blocks/borderDashes.ts";
import { BLOCK_DRAWINGS, drawingOf } from "../src/blocks/registry.ts";
import {
  canvasFontOf,
  colorNumber,
  fontOf,
  inkOn,
  type OwnLook,
  shapeLook,
  textStyle,
} from "../src/blocks/styleLook.ts";
import { readSceneTheme, type SceneTheme } from "../src/sceneTheme.ts";
import { FALLBACK_STICKY_PAPER, FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { MAX_INTERNED, StyleInterner } from "../src/styleInterning.ts";

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 120,
    title: "",
    text: "a = 1",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A field of an instruction's style, as a number, or NaN.
 */
function styleNumber(style: unknown, field: string): number {
  if (typeof style !== "object" || style === null) return Number.NaN;
  const value: unknown = Reflect.get(style, field);
  return typeof value === "number" ? value : Number.NaN;
}

/**
 * What a shape paints, one line an instruction: its action, color, opacity and width.
 */
function paints(card: Graphics): string[] {
  return card.context.instructions.map((instruction) => {
    const style: unknown = Reflect.get(instruction.data, "style");
    const width = instruction.action === "stroke" ? ` ${styleNumber(style, "width")}` : "";
    return `${instruction.action} ${styleNumber(style, "color").toString(16)} ${
      styleNumber(style, "alpha")
    }${width}`;
  });
}

/**
 * What one kind's drawing paints for a block.
 */
function drawn(shown: SceneBlock, theme: SceneTheme = FALLBACK_THEME, far = false): string[] {
  const card = new Graphics();
  const drawing = shown.kind === "sticky" ? drawingOf("sticky") : BLOCK_DRAWINGS.note;
  drawing.drawShape(card, shown, shown.h, theme, far);
  const painted = paints(card);
  card.destroy();
  return painted;
}

/**
 * What a card painted before styles: one rounded path in its fill with a 1 unit hairline, the
 * theme's border unless the kind edges it in a color of its own.
 */
function before(fill: number, border = FALLBACK_THEME.border): string[] {
  const card = new Graphics();
  card.roundRect(0, 0, 200, 120, 14).fill(fill).stroke({ width: 1, color: border });
  const painted = paints(card);
  card.destroy();
  return painted;
}

/**
 * The dark theme's values for pink, its ink and the pink and amber tones' borders.
 */
const DARK_TOKENS: ReadonlyMap<string, string> = new Map([
  ["--board-color-pink", "#5e1a3a"],
  ["--board-color-pink-ink", "#ffc6df"],
  ["--tone-pink-border", "#5a2442"],
  ["--tone-amber-border", "#574416"],
  ["--board-sticky-pink", "#d783c4"],
  ["--board-sticky-pink-ink", "#1a1a1a"],
]);

/**
 * A theme whose palette and tones read the dark theme's values for pink, as its tokens do.
 */
const DARK_PINK: SceneTheme = readSceneTheme((token) => DARK_TOKENS.get(token) ?? "");

/**
 * What a sticky's drawing paints, with the wash's bands left out: its paper, and any stroke.
 */
function stickyPaint(style: SceneBlock["style"], theme: SceneTheme = FALLBACK_THEME): string[] {
  return drawn(block({ kind: "sticky", style }), theme).slice(0, -WASH_BANDS);
}

/**
 * A paper's fill as the drawing paints it, from its `#rrggbb`.
 */
function paperFill(hex: string): string {
  return `fill ${Number.parseInt(hex.slice(1), 16).toString(16)} 1`;
}

Deno.test("style drawing: a block with no style is drawn exactly as before styles", () => {
  assertEquals(drawn(block()), before(FALLBACK_THEME.card));
  // A sticky with no color is on light yellow paper, with no edge (ADR-0442).
  assertEquals(stickyPaint(NO_STYLE), [paperFill(STICKY_PAPER_LIGHT.light_yellow.fill)]);
  // Far out, a plain tile in the fill.
  assertEquals(drawn(block(), FALLBACK_THEME, true), [
    `fill ${FALLBACK_THEME.card.toString(16)} 1`,
  ]);
});

Deno.test("style drawing: a fill and a border as the style says, in the palette's values", () => {
  const pink = FALLBACK_THEME.palette.get("pink")?.fill ?? -1;
  const blue = FALLBACK_THEME.palette.get("blue")?.fill ?? -1;
  assertEquals(
    drawn(block({ style: { fill: "pink", fillOpacity: 0.5, border: "blue", borderWidth: 4 } })),
    [`fill ${pink.toString(16)} 0.5`, `stroke ${blue.toString(16)} 1 4`],
  );
  assertEquals(drawn(block({ style: { fill: "#1a2b3c" } }))[0], "fill 1a2b3c 1");
  assertEquals(drawn(block({ style: { fill: "none" } })), [
    `stroke ${FALLBACK_THEME.border.toString(16)} 1 1`,
  ]);
  assertEquals(drawn(block({ style: { border: "none" } })), [
    `fill ${FALLBACK_THEME.card.toString(16)} 1`,
  ]);
  assertEquals(drawn(block({ style: { borderWidth: 0 } })).length, 1, "a border 0 wide is none");
  assertEquals(drawn(block({ style: { borderOpacity: 0, fillOpacity: 0 } })), [
    `fill ${FALLBACK_THEME.card.toString(16)} 0`,
    `stroke ${FALLBACK_THEME.border.toString(16)} 0 1`,
  ]);
  // A sticky draws the name in its paper, never the palette's value (ADR-0442).
  const sticky = drawn(block({ kind: "sticky", style: { fill: "pink" } }));
  assertEquals(sticky[0], paperFill(STICKY_PAPER_LIGHT.pink.fill));
  assertNotEquals(sticky[0], `fill ${pink.toString(16)} 1`);
});

Deno.test("style drawing: a theme switch draws a name in the theme's value, a custom color as stored", () => {
  assertEquals(drawn(block({ style: { fill: "pink" } }), DARK_PINK)[0], "fill 5e1a3a 1");
  assertNotEquals(drawn(block({ style: { fill: "pink" } }))[0], "fill 5e1a3a 1");
  assertEquals(drawn(block({ style: { fill: "#1a2b3c" } }), DARK_PINK)[0], "fill 1a2b3c 1");
  // The sticky's text is the color's paired ink in each theme.
  const ink = textStyle(STICKY, { fill: "pink" }, DARK_PINK, own(DARK_PINK));
  assertEquals(ink.color, 0xffc6df);
});

/**
 * A kind's own look, as the note draws it.
 */
function own(theme: SceneTheme) {
  return {
    fill: theme.card,
    border: theme.border,
    borderWidth: 1,
    radius: 14,
    foreground: theme.cardForeground,
    font: "mono" as const,
    textSize: 14,
  };
}

Deno.test("style drawing: a sticky is paper in its color, with no edge, in light and dark (ADR-0442)", () => {
  for (const color of STICKY_COLORS) {
    const painted = stickyPaint({ fill: color });
    assertEquals(painted, [paperFill(STICKY_PAPER_LIGHT[color].fill)], color);
    assertEquals(
      stickyPaperColor({ fill: color }, FALLBACK_THEME).ink,
      Number.parseInt(
        STICKY_PAPER_LIGHT[color].ink.slice(1),
        16,
      ),
      color,
    );
  }
  // Dark: the paper tokens' dark values, with dark ink.
  assertEquals(stickyPaint({ fill: "pink" }, DARK_PINK), [paperFill("#d783c4")]);
  assertEquals(stickyPaperColor({ fill: "pink" }, DARK_PINK).ink, 0x1a1a1a);
  // A custom color is drawn as stored, with black or white ink and no edge (#1800).
  assertEquals(stickyPaint({ fill: "#1a2b3c" }), ["fill 1a2b3c 1"]);
  assertEquals(stickyPaperColor({ fill: "#1a2b3c" }, FALLBACK_THEME).ink, 0xffffff);
  // The wash: WASH_BANDS white bands over the lower half, adding up to the token's opacity.
  const bands = drawn(block({ kind: "sticky" })).slice(-WASH_BANDS);
  assertEquals(bands.length, WASH_BANDS);
  const alpha = Number(bands[0]?.split(" ")[2]);
  assertEquals(bands.every((band) => band.startsWith("fill ffffff")), true);
  assert(Math.abs(1 - (1 - alpha) ** WASH_BANDS - FALLBACK_STICKY_PAPER.wash.alpha) < 1e-9);
  // Far out, one tile in the paper: no wash.
  assertEquals(drawn(block({ kind: "sticky" }), FALLBACK_THEME, true), [
    paperFill(STICKY_PAPER_LIGHT.light_yellow.fill),
  ]);
});

Deno.test("style drawing: a sticky's paper from a hostile style or theme is the default's, never broken (ADR-0442)", () => {
  const yellow = stickyPaperColor(NO_STYLE, FALLBACK_THEME);
  const hostile: unknown[] = [
    null,
    "pink",
    7,
    { fill: "__proto__" },
    { fill: "white" },
    { fill: "Pink" },
    { fill: "pіnk" },
    { fill: "<b>pink</b>" },
    { fill: "pink".repeat(10_000) },
    JSON.parse('{"__proto__": {"fill": "pink"}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ fill: word })),
  ];
  for (const style of hostile) {
    assertEquals(stickyPaperColor(style, FALLBACK_THEME), yellow, JSON.stringify(style));
  }
  // A theme with no papers falls back to the model's light yellow.
  const bare = { ...FALLBACK_THEME, stickyPaper: { ...FALLBACK_STICKY_PAPER, colors: new Map() } };
  assertEquals(stickyPaperColor({ fill: "pink" }, bare).fill, 0xfff79e);
  // An unreadable token takes the paper's light value.
  const unreadable = readSceneTheme((token) => token === "--board-sticky-pink" ? "red;" : "");
  assertEquals(unreadable.stickyPaper?.colors.get("pink")?.fill, 0xfd9ae7);
});

Deno.test("style drawing: hostile styles draw as the kind's own, never broken", () => {
  const hostile: unknown[] = [
    null,
    "pink",
    7,
    ["fill"],
    { fill: "__proto__" },
    { fill: 7 },
    { fill: "rgb(1,2,3)" },
    { borderWidth: Number.NaN },
    { borderWidth: 1e309 },
    { fontSize: -1 },
    JSON.parse('{"__proto__": {"fill": "pink"}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: "pink" })),
  ];
  for (const style of hostile) {
    const look = shapeLook(NOTE, style, FALLBACK_THEME, own(FALLBACK_THEME));
    assertEquals(look.fill, FALLBACK_THEME.card, JSON.stringify(style));
    assertEquals(look.borderWidth, 1, JSON.stringify(style));
    const text = textStyle(NOTE, style, FALLBACK_THEME, own(FALLBACK_THEME));
    assertEquals(text.fontSize, 14);
  }
  // A sticky's fill outside its sixteen colors is its own look's.
  const sticky = shapeLook(STICKY, { fill: "white" }, FALLBACK_THEME, own(FALLBACK_THEME));
  assertEquals(sticky.fill, FALLBACK_THEME.card);
  assertEquals(colorNumber("auto", FALLBACK_THEME), undefined);
  assertEquals(
    colorNumber("light_gray", FALLBACK_THEME),
    FALLBACK_THEME.palette.get("light_gray")?.fill,
  );
  assertEquals(inkOn("#ffffff", FALLBACK_THEME, own(FALLBACK_THEME)), 0x000000);
  assertEquals(inkOn("#000000", FALLBACK_THEME, own(FALLBACK_THEME)), 0xffffff);
  // A fill or a text color of the block's own inks its results too (#130); the kind's own does not.
  const inked = (style: Record<string, unknown>) =>
    textStyle(NOTE, style, FALLBACK_THEME, own(FALLBACK_THEME)).inked;
  assertEquals(
    [inked({}), inked({ fill: "none" }), inked({ fill: "pink" }), inked({ textColor: "blue" })],
    [false, false, true, true],
  );
  assertEquals(inked({ textColor: "auto" }), false);
});

Deno.test("style drawing: dashed and dotted borders as segments, kept per size and style", () => {
  const dashed = drawn(block({ style: { borderStyle: "dashed", borderWidth: 2 } }));
  assertEquals(dashed, [
    `fill ${FALLBACK_THEME.card.toString(16)} 1`,
    `stroke ${FALLBACK_THEME.border.toString(16)} 1 2`,
  ]);
  const dotted = drawn(block({ style: { borderStyle: "dotted", borderWidth: 2 } }));
  assertEquals(dotted.length, 2);
  assert(dotted[1]?.startsWith("fill "), "a dotted border is round dots, filled");
  const marks = borderMarks(200, 120, 14, 2, "dashed");
  assert(marks === borderMarks(200, 120, 14, 2, "dashed"), "kept per size and style");
  // A dash is 4 widths long, then a gap of 2: the first dash runs from the top edge's start.
  assertEquals(marks.values.slice(0, 4), [14, 0, 22, 0]);
  assertEquals(marks.values.slice(4, 8), [26, 0, 34, 0]);
  const dots = borderMarks(200, 120, 14, 2, "dotted");
  assertEquals([dots.dotRadius, dots.values.slice(0, 2)], [1, [15, 0]]);
  // A huge block is drawn with at most MAX_BORDER_MARKS marks.
  assert(borderMarks(1e6, 1e6, 0, 1, "dashed").values.length / 4 <= MAX_BORDER_MARKS + 4);
  for (const [w, h, width] of [[0, 10, 1], [10, Number.NaN, 1], [10, 10, -1], [10, 10, Infinity]]) {
    assertEquals(borderMarks(w ?? 0, h ?? 0, 0, width ?? 0, "dashed").values.length, 0);
  }
});

Deno.test("style drawing: text in its color, typeface, size and alignment", () => {
  const theme = FALLBACK_THEME;
  const sticky = textStyle(STICKY, NO_STYLE, theme, own(theme));
  assertEquals([sticky.align, sticky.verticalAlign], ["center", "middle"]);
  const styled = textStyle(
    NOTE,
    {
      textColor: "#102030",
      textOpacity: 0.5,
      fontFamily: "serif",
      fontSize: 28,
      textAlign: "right",
    },
    theme,
    own(theme),
  );
  assertEquals(
    [
      styled.color,
      styled.alpha,
      styled.fontFamily,
      styled.titleFontFamily,
      styled.fontSize,
      styled.align,
    ],
    [0x102030, 0.5, fontStack("serif"), fontStack("serif"), 28, "right"],
  );
  // The lines sit in the middle of the room when the style says so.
  const tall = block({ h: 400, text: "one" });
  const top = linePlacement(tall, { ...styled, verticalAlign: "top" }, []);
  const middle = linePlacement(tall, { ...styled, verticalAlign: "middle" }, []);
  const bottom = linePlacement(tall, { ...styled, verticalAlign: "bottom" }, []);
  assert(top.top < middle.top && middle.top < bottom.top, `${top.top} ${middle.top} ${bottom.top}`);
  assertEquals(top.lineHeight, 44, "a line is 22 units at 14, in proportion");
});

Deno.test("style drawing: equal styles share one object, and an unchanged block is not redrawn", () => {
  const interner = new StyleInterner();
  const first = interner.intern({ fill: "pink", border: "blue" });
  assert(interner.intern({ border: "blue", fill: "pink" }) === first, "field order does not count");
  assert(Object.isFrozen(first));
  assert(interner.intern({}) === NO_STYLE);
  assert(Reflect.apply(interner.intern, interner, ["pink"]) === NO_STYLE);
  for (let index = 0; index < MAX_INTERNED + 10; index++) {
    interner.intern({ fontSize: 8 + index % 280, borderWidth: index % 24 });
  }
  assert(interner.size <= MAX_INTERNED);
  // The sprite compares styles by identity.
  const one = block({ style: first });
  const results: readonly never[] = [];
  const at = { results, theme: FALLBACK_THEME, showText: true };
  assert(sameDrawing({ block: one, ...at }, { block: { ...one, x: 50 }, ...at }));
  assert(
    !sameDrawing({ block: one, ...at }, { block: { ...one, style: { fill: "pink" } }, ...at }),
  );
  const sprite = new BlockSprite(one, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(one, results, FALLBACK_THEME, true);
  assert(!sprite.changes({ ...one, x: 9 }, results, FALLBACK_THEME, true));
  assert(
    sprite.changes(
      { ...one, style: interner.intern({ fill: "blue" }) },
      results,
      FALLBACK_THEME,
      true,
    ),
  );
  sprite.destroy();
});

Deno.test("style drawing: a collapsed card keeps its fill and border", () => {
  const collapsed = drawn(
    block({ collapsed: true, h: 44, style: { fill: "pink", border: "blue" } }),
  );
  assertEquals(collapsed.length, 2);
  assertEquals(
    collapsed[0],
    `fill ${(FALLBACK_THEME.palette.get("pink")?.fill ?? -1).toString(16)} 1`,
  );
});

Deno.test("fontOf draws sans and mono in the theme's faces, a listed id in its bundled face and anything else in the canvas face", () => {
  const theme = FALLBACK_THEME;
  assertEquals(fontOf("sans", theme), theme.fontSans);
  assertEquals(fontOf("mono", theme), theme.fontMono);
  assertEquals(fontOf("caveat", theme), fontStack("caveat"));
  assert(fontOf("serif", theme).startsWith('"Noto Serif"'));
  // A newer build's id, a prototype name, an empty, a look-alike or an oversized name read as
  // the canvas face (ADR-0415).
  const hostile = ["handwriting-9", "__proto__", "constructor", "", "ѕerif", "x".repeat(10_000)];
  for (const name of hostile) {
    assertEquals(fontOf(name, theme), theme.fontCanvas, name.slice(0, 20));
  }
});

Deno.test("text that names no face is drawn in the canvas faces, and a stored sans or mono keeps its face (ADR-0415)", () => {
  const theme = { ...FALLBACK_THEME, fontCanvas: "CANVAS", fontCanvasMono: "CANVAS MONO" };
  const canvasOwn = (font: "sans" | "mono"): OwnLook => ({
    fill: 0,
    border: 0,
    borderWidth: 1,
    radius: 0,
    foreground: 0,
    font,
    textSize: 16,
  });
  // No stored face: the canvas faces, the mono one for a note's lines.
  const unset = textStyle(STICKY, {}, theme, canvasOwn("sans"));
  assertEquals(unset.fontFamily, "CANVAS");
  assertEquals(unset.titleFontFamily, "CANVAS");
  assertEquals(textStyle(NOTE, {}, theme, canvasOwn("mono")).fontFamily, "CANVAS MONO");
  assertEquals(textStyle(NOTE, {}, theme, canvasOwn("mono")).titleFontFamily, "CANVAS");
  // A stored sans or mono is an older board's choice and keeps its face.
  const sans = textStyle(STICKY, { fontFamily: "sans" }, theme, canvasOwn("sans"));
  assertEquals(sans.fontFamily, theme.fontSans, "an older board's sans keeps Bricolage Grotesque");
  assertEquals(sans.titleFontFamily, theme.fontSans);
  const mono = textStyle(NOTE, { fontFamily: "mono" }, theme, canvasOwn("mono"));
  assertEquals(mono.fontFamily, theme.fontMono, "an older board's mono keeps DM Mono");
  assertEquals(canvasFontOf("sans", theme), "CANVAS");
  assertEquals(canvasFontOf("mono", theme), "CANVAS MONO");
  for (const hostile of [{ fontFamily: "__proto__" }, { fontFamily: 7 }, null, "x", []]) {
    assertEquals(textStyle(STICKY, hostile, theme, canvasOwn("sans")).fontFamily, "CANVAS");
  }
});
