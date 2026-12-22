/**
 * @module
 * A shape in an image of the board (#197, ADR-0098), painted from the shapes plugin's drawing by
 * the canvas's image export (`paintBlock`): its line lands on the card's baseline inside its text
 * box, it writes in the card's foreground in either theme, and hostile text paints on its lines
 * inside the block.
 */
import "#plugin-words";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { composePage } from "@notorious/app/page";
import {
  FALLBACK_THEME,
  type ImageContext,
  paintBlock,
  type SceneBlock,
  type SceneTheme,
} from "@notorious/canvas/plugin";
import { SHAPES_PAGE } from "../module.ts";
import { shapeFit } from "../src/shapeDrawing.ts";

// The image export paints a block by its kind's drawing, which joins when the page is composed.
composePage([SHAPES_PAGE]);

/**
 * The font's ascent and descent as shares of its size, and the em box's top above the baseline.
 */
const ASCENT = 0.96875;
const DESCENT = 0.2421875;
const EM_TOP = 0.8;

/**
 * One line of text painted: what it says, its baseline and its ink.
 */
interface PaintedLine {
  readonly text: string;
  readonly baseline: number;
  readonly ink: string;
}

/**
 * The type size a CSS font names, in pixels.
 */
function sizeOf(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match === null ? 14 : Number(match[1]);
}

/**
 * A 2D context that keeps each line of text painted and measures text by its size.
 */
function measuringContext(): ImageContext & { readonly lines: PaintedLine[] } {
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
      return {
        width: text.length * size * 0.5,
        fontBoundingBoxAscent: (ASCENT - EM_TOP) * size,
        fontBoundingBoxDescent: (EM_TOP + DESCENT) * size,
      };
    },
  };
  return context;
}

/**
 * Where the card's lines sit: centered in `room`, each glyph in the middle of its line.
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
 * A 220 by 140 shape holding `text`.
 */
function shape(text = "Budget"): SceneBlock {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 220,
    h: 140,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The canvas's light theme, and one with the dark theme's card foreground.
 */
const THEMES: readonly (readonly [string, SceneTheme])[] = [
  ["light", FALLBACK_THEME],
  ["dark", { ...FALLBACK_THEME, cardForeground: 0xf4f4f1 }],
];

/**
 * A theme color as CSS writes it.
 */
function hex(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

Deno.test("shape picture: its line lands on the card's baseline in its text box", () => {
  const block = shape();
  const context = measuringContext();
  paintBlock(context, block, FALLBACK_THEME);
  const fit = shapeFit(block, FALLBACK_THEME);
  const room = { top: fit.box.y + fit.inset, h: fit.box.h - fit.inset * 2 };
  const expected = cardBaselines(fit.lines.length, fit.lineHeight, fit.fontSize, room);
  assertEquals(context.lines.map((line) => line.text), ["Budget"]);
  assertAlmostEquals(context.lines[0]?.baseline ?? Number.NaN, expected[0] ?? 0, 1e-6);
});

Deno.test("shape picture: it writes in the card's foreground in both themes", () => {
  for (const [name, theme] of THEMES) {
    const context = measuringContext();
    paintBlock(context, shape(), theme);
    assertEquals(context.lines[0]?.ink, hex(theme.cardForeground), name);
  }
});

Deno.test("shape picture: hostile text paints on the card's lines inside the shape", () => {
  for (const text of TEXT_EDGES) {
    const shown = shape(text);
    const context = measuringContext();
    paintBlock(context, shown, FALLBACK_THEME);
    for (const line of context.lines) {
      assert(Number.isFinite(line.baseline), JSON.stringify(text));
      assert(line.baseline > 0 && line.baseline < shown.h, JSON.stringify(text));
    }
  }
});
