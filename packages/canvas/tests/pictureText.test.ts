/**
 * @module
 * A sticky's text in an exported picture where and in the color its card shows it (a shape's is
 * the shapes plugin's picture test, #1419): each block is painted by the picture's painter on a
 * 2D context that measures the font as a browser does, and set as the kit's card sets it (its
 * fitted lines centered in its room, each line `line-height` tall with the font's box in its
 * middle), and every line's baseline and ink are compared. The default sticky writes in the
 * page's `foreground`, not the amber tone's ink, in both themes; a sticky with a color keeps its
 * color's ink. Hostile text and a context that measures no font still paint, the em box standing
 * in.
 */
import { STICKY_INSET, stickyFit } from "#sticky-drawing";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { readSceneTheme, type SceneTheme } from "../src/sceneTheme.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { cssHex, type ImageContext, paintBlock } from "../src/selectionImage.ts";

/**
 * The font's ascent and descent as shares of its size (about Inter's), and where a 2D canvas's
 * "top" sits above the baseline: the em box's top.
 */
const ASCENT = 0.96875;
const DESCENT = 0.2421875;
const EM_TOP = 0.8;

/**
 * A line of text the painter drew: its text, its baseline in the block's units and its ink.
 */
interface PaintedLine {
  readonly text: string;
  readonly baseline: number;
  readonly ink: string;
}

/**
 * The size in a CSS font, as the painter sets it (`45px Inter`).
 */
function sizeOf(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match === null ? 14 : Number(match[1]);
}

/**
 * A 2D context that keeps each line of text painted with its baseline and ink, measuring the
 * font's box from the em box's top as a browser does with `textBaseline` "top", or measuring no
 * font at all when `measures` is false.
 */
function measuringContext(measures = true): ImageContext & { readonly lines: PaintedLine[] } {
  const lines: PaintedLine[] = [];
  const nothing = () => undefined;
  const context = {
    lines,
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt" as const,
    lineJoin: "miter" as const,
    font: "",
    textAlign: "left" as const,
    textBaseline: "top" as const,
    beginPath: nothing,
    closePath: nothing,
    moveTo: nothing,
    lineTo: nothing,
    quadraticCurveTo: nothing,
    bezierCurveTo: nothing,
    rect: nothing,
    roundRect: nothing,
    arc: nothing,
    ellipse: nothing,
    fill: nothing,
    stroke: nothing,
    fillRect: nothing,
    save: nothing,
    restore: nothing,
    translate: nothing,
    rotate: nothing,
    scale: nothing,
    clip: nothing,
    fillText(text: string, _x: number, y: number) {
      // From the em box's top, the baseline is EM_TOP of the size below.
      const ink = typeof context.fillStyle === "string" ? context.fillStyle : "";
      lines.push({ text, baseline: y + EM_TOP * sizeOf(context.font), ink });
    },
    measureText(text: string) {
      const size = sizeOf(context.font);
      const width = text.length * size * 0.5;
      if (!measures) return { width };
      return {
        width,
        fontBoundingBoxAscent: (ASCENT - EM_TOP) * size,
        fontBoundingBoxDescent: (EM_TOP + DESCENT) * size,
      };
    },
  };
  return context;
}

/**
 * The baselines the kit's card sets `count` lines on, `lineHeight` apart at `size`, centered in
 * a room `room` tall whose top is `top`: each line's font box in the middle of its line.
 */
function cardBaselines(
  count: number,
  lineHeight: number,
  size: number,
  room: { readonly top: number; readonly h: number },
): number[] {
  const first = room.top + (room.h - count * lineHeight) / 2;
  const inLine = (lineHeight - (ASCENT + DESCENT) * size) / 2 + ASCENT * size;
  return Array.from({ length: count }, (_, index) => first + index * lineHeight + inLine);
}

/**
 * A block with its defaults filled in: the issue's default sticky, 240 by 240.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 240,
    h: 240,
    title: "",
    text: "Call the plumber today",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The kit's dark theme as the page's tokens give it, for the colors the sticky's text reads.
 */
const DARK_TOKENS: Readonly<Record<string, string>> = Object.freeze({
  "--foreground": "#f4f4f1",
  "--card-foreground": "#f4f4f1",
  "--tone-amber-fg": "#f2c46b",
  "--tone-amber-bg": "#3a2e12",
  "--board-sticky-light-yellow": "#d9d286",
  "--board-sticky-light-yellow-ink": "#1a1a1a",
  "--board-sticky-black": "#333336",
  "--board-sticky-black-ink": "#f4f4f1",
});

/**
 * The kit's light and dark themes as the canvas reads them.
 */
const THEMES: readonly (readonly [string, SceneTheme])[] = [
  ["light", FALLBACK_THEME],
  ["dark", readSceneTheme((token) => DARK_TOKENS[token] ?? "")],
];

Deno.test("picture text: a sticky's lines land on the card's baselines", () => {
  const sticky = block();
  const context = measuringContext();
  paintBlock(context, sticky, FALLBACK_THEME);
  const fit = stickyFit(sticky, FALLBACK_THEME);
  const room = { top: STICKY_INSET, h: sticky.h - STICKY_INSET * 2 };
  const expected = cardBaselines(fit.lines.length, fit.lineHeight, fit.fontSize, room);
  assertEquals(context.lines.length, expected.length);
  context.lines.forEach((line, index) => {
    assertAlmostEquals(line.baseline, expected[index] ?? Number.NaN, 1e-6, line.text);
  });
  // The lines sit round the sticky's middle, as the card's do, not 12 units above it.
  const middle = (expected[0] ?? 0) + ((expected.at(-1) ?? 0) - (expected[0] ?? 0)) / 2;
  const painted = context.lines;
  const paintedMiddle = (painted[0]?.baseline ?? 0) +
    ((painted.at(-1)?.baseline ?? 0) - (painted[0]?.baseline ?? 0)) / 2;
  assertAlmostEquals(paintedMiddle, middle, 1e-6);
});

Deno.test("picture text: a default sticky writes in its paper's ink in both themes (ADR-0442)", () => {
  for (const [name, theme] of THEMES) {
    const context = measuringContext();
    paintBlock(context, block(), theme);
    assert(context.lines.length > 0, name);
    const ink = theme.stickyPaper?.colors.get("light_yellow")?.ink;
    assert(ink !== undefined, name);
    for (const line of context.lines) assertEquals(line.ink, cssHex(ink), `${name}: ${line.text}`);
  }
  // Dark: the dark paper's dark ink, never the page's light foreground nor the amber tone's ink.
  const dark = measuringContext();
  paintBlock(dark, block(), readSceneTheme((token) => DARK_TOKENS[token] ?? ""));
  assertEquals(dark.lines[0]?.ink, "#1a1a1a");
  assert(dark.lines.every((line) => line.ink !== "#f2c46b"), "not the amber tone's ink");
});

Deno.test("picture text: a sticky with a color of its own keeps its paper's ink (ADR-0442)", () => {
  for (const [name, theme] of THEMES) {
    const context = measuringContext();
    paintBlock(context, block({ style: { fill: "black" } }), theme);
    const ink = theme.stickyPaper?.colors.get("black")?.ink;
    assert(ink !== undefined, name);
    assertEquals(context.lines[0]?.ink, cssHex(ink), name);
  }
  // A custom color takes black or white, whichever reads (#1800).
  const custom = measuringContext();
  paintBlock(custom, block({ style: { fill: "#102030" } }), FALLBACK_THEME);
  assertEquals(custom.lines[0]?.ink, "#ffffff");
});

Deno.test("picture text: with no font measured, the em box is centered in each line", () => {
  const sticky = block();
  const context = measuringContext(false);
  paintBlock(context, sticky, FALLBACK_THEME);
  const fit = stickyFit(sticky, FALLBACK_THEME);
  const top = STICKY_INSET + (sticky.h - STICKY_INSET * 2 - fit.lines.length * fit.lineHeight) / 2;
  const drop = (fit.lineHeight - fit.fontSize) / 2;
  const first = context.lines[0];
  assert(first !== undefined);
  assertAlmostEquals(first.baseline, top + drop + EM_TOP * fit.fontSize, 1e-6);
});

Deno.test("picture text: hostile text in a sticky paints on the card's lines", () => {
  // A shape's is the shapes plugin's picture test.
  for (const text of TEXT_EDGES) {
    for (const kind of ["sticky"]) {
      const shown = block({ kind, text });
      const context = measuringContext();
      paintBlock(context, shown, FALLBACK_THEME);
      // Every line painted sits inside the block, whatever the text held.
      for (const line of context.lines) {
        assert(Number.isFinite(line.baseline), `${kind}: ${JSON.stringify(text)}`);
        assert(line.baseline > 0 && line.baseline < shown.h, `${kind}: ${JSON.stringify(text)}`);
      }
    }
  }
});
