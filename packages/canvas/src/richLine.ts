/**
 * @module
 * One line of rich text drawn by Pixi at the middle level of detail and by an image of the board
 * (#170, ADR-0121): its runs side by side, each in its weight, slant and ink, a highlight behind
 * a run, a line under a link or an underlined run and through a struck one, and a list line
 * indented by its level after its marker. Both read the runs from textRuns.ts, so the two look
 * alike.
 */
import { Container, Graphics, Text } from "pixi.js";
import type { TextStyle } from "./blocks/styleLook.ts";
import {
  itemOfLine,
  lineRuns,
  lineStart,
  LIST_LEVEL_EM,
  type RichLines,
  runOffsets,
  type TextRun,
} from "./textRuns.ts";
import type { SceneTheme } from "./sceneTheme.ts";
import { fontWidths } from "./fontWidths.ts";

/**
 * A line to draw: its text, where it starts in the block's text, and where it goes: `x` as the
 * body's alignment places it, `y` its top.
 */
export interface RichLineAt {
  readonly text: string;
  readonly from: number;
  readonly x: number;
  readonly y: number;
}

/**
 * How thick a line under or through text is, as a share of the type size, never under a pixel.
 */
const RULE = 0.07;

/**
 * Where the line under text sits, and the line through it, as shares of the type size from the
 * text's top.
 */
const UNDER_AT = 1.02;
const THROUGH_AT = 0.56;

/**
 * Where a line's runs start across and the list marker it draws: indented by its level when it is
 * a list line aligned left, else placed by the alignment from `x`.
 */
function placed(
  rich: RichLines,
  line: RichLineAt,
  body: TextStyle,
  width: number,
): { readonly start: number; readonly marker: string | null; readonly markerX: number } {
  const listed = itemOfLine(rich, line.from);
  const level = LIST_LEVEL_EM * body.fontSize;
  const indent = listed === null || body.align !== "left" ? 0 : (listed.item.indent + 1) * level;
  const start = lineStart(body.align, line.x, width) + indent;
  return {
    start,
    marker: listed?.first === true ? listed.marker : null,
    markerX: start - level / 2,
  };
}

/**
 * The Pixi pieces of one rich line: the highlights and lines in one Graphics under the runs' Text,
 * then the marker. Answers them in the order to add them.
 */
export function richLineParts(
  rich: RichLines,
  line: RichLineAt,
  body: TextStyle,
  theme: SceneTheme,
): Container[] {
  const runs = lineRuns(line.text, line.from, rich.marks, theme);
  const texts = runs.map((run) =>
    new Text({
      text: run.text,
      style: {
        fontFamily: body.fontFamily,
        fontSize: body.fontSize,
        fill: run.color ?? body.color,
        fontWeight: run.bold ? "700" : "normal",
        fontStyle: run.italic ? "italic" : "normal",
      },
    })
  );
  // Widths from the typeface's measured characters, as the layout and the sticky fit take them.
  const widths = runs.map((run) => runWidth(run, body));
  const { offsets, width } = runOffsets(widths);
  const at = placed(rich, line, body, width);
  const rules = new Graphics();
  runs.forEach((run, index) => {
    const left = at.start + (offsets[index] ?? 0);
    const text = texts[index];
    if (text === undefined) return;
    text.alpha = body.alpha;
    text.position.set(left, line.y);
    drawRules(rules, run, { left, top: line.y, width: widths[index] ?? 0 }, body);
  });
  const parts: Container[] = [rules, ...texts];
  if (at.marker !== null) {
    const marker = new Text({
      text: at.marker,
      style: { fontFamily: body.fontFamily, fontSize: body.fontSize, fill: body.color },
    });
    marker.alpha = body.alpha;
    marker.anchor.set(0.5, 0);
    marker.position.set(at.markerX, line.y);
    parts.push(marker);
  }
  return parts;
}

/**
 * How many Pixi pieces a rich line takes: a Text a run, the Graphics under them, and its marker;
 * what the frame's budget counts before it is built.
 */
export function richPartCount(
  rich: RichLines | undefined,
  line: { readonly text: string; readonly from?: number },
  theme: SceneTheme,
): number {
  if (rich === undefined || line.from === undefined) return 1;
  const runs = lineRuns(line.text, line.from, rich.marks, theme).length;
  return runs + 1 + (itemOfLine(rich, line.from)?.first === true ? 1 : 0);
}

/**
 * A run's highlight behind it and its lines under and through it.
 */
function drawRules(
  rules: Graphics,
  run: TextRun,
  box: { readonly left: number; readonly top: number; readonly width: number },
  body: TextStyle,
): void {
  const size = body.fontSize;
  const thick = Math.max(1, size * RULE);
  const ink = run.color ?? body.color;
  if (run.highlight !== null) {
    rules.rect(box.left, box.top, box.width, size * 1.2).fill({ color: run.highlight });
  }
  if (run.underline) {
    rules.rect(box.left, box.top + size * UNDER_AT, box.width, thick).fill({ color: ink });
  }
  if (run.strike) {
    rules.rect(box.left, box.top + size * THROUGH_AT, box.width, thick).fill({ color: ink });
  }
}

/**
 * The part of a 2D canvas a rich line is painted on.
 */
export interface RichLineContext {
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
  fillText(text: string, x: number, y: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  measureText(text: string): { readonly width: number };
}

/**
 * How wide a run is drawn: its characters' measured widths at the body's size, bold ones bold.
 */
export function runWidth(run: TextRun, body: TextStyle): number {
  const measure = fontWidths(body.fontFamily);
  let width = 0;
  for (const character of run.text) width += measure(character, run.bold, body.fontSize);
  return width * body.fontSize;
}

/**
 * The CSS font a run is painted in.
 */
export function runFont(run: TextRun, body: TextStyle): string {
  return `${run.italic ? "italic " : ""}${
    run.bold ? "700 " : ""
  }${body.fontSize}px ${body.fontFamily}`;
}

/**
 * Paints one rich line on a 2D canvas, as the GPU draws it, with `hex` for each color.
 */
export function paintRichLine(
  context: RichLineContext,
  rich: RichLines,
  line: RichLineAt,
  paint: {
    readonly body: TextStyle;
    readonly theme: SceneTheme;
    readonly hex: (color: number) => string;
  },
): void {
  const { body, theme, hex } = paint;
  // Each run measured in its own font, then the line placed by its alignment and list level.
  const runs = lineRuns(line.text, line.from, rich.marks, theme);
  const widths = runs.map((run) => {
    context.font = runFont(run, body);
    return context.measureText(run.text).width;
  });
  const { offsets, width } = runOffsets(widths);
  const at = placed(rich, line, body, width);
  const size = body.fontSize;
  context.textAlign = "left";
  // Each run: its highlight, its text in its ink and font, then its lines under and through.
  runs.forEach((run, index) => {
    const left = at.start + (offsets[index] ?? 0);
    const runWidth = widths[index] ?? 0;
    const ink = hex(run.color ?? body.color);
    if (run.highlight !== null) {
      context.fillStyle = hex(run.highlight);
      context.fillRect(left, line.y, runWidth, size * 1.2);
    }
    context.fillStyle = ink;
    context.font = runFont(run, body);
    context.fillText(run.text, left, line.y);
    const thick = Math.max(1, size * RULE);
    if (run.underline) context.fillRect(left, line.y + size * UNDER_AT, runWidth, thick);
    if (run.strike) context.fillRect(left, line.y + size * THROUGH_AT, runWidth, thick);
  });
  if (at.marker !== null) {
    context.fillStyle = hex(body.color);
    context.font = `${size}px ${body.fontFamily}`;
    context.textAlign = "center";
    context.fillText(at.marker, at.markerX, line.y);
  }
  context.textAlign = body.align;
  context.font = `${size}px ${body.fontFamily}`;
}
