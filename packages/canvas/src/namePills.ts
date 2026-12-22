/**
 * @module
 * The name chip a person's or an agent's mark carries on the board (#1809, blocks K12): one chip
 * for a selection and for a hold alike, 20 px tall in `text-caption` 13 with 8 px each side, fully
 * rounded, in the holder's color with the text color that reads on it. An agent's chip starts
 * with the agent mark, a small robot glyph, so an agent never reads as a person, and every agent
 * shares the `assistant` color, told apart by name.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["Name, cut to 80 code units"] --> WIDTH["namePillWidth: text, padding, agent mark"]
 *   WIDTH --> PLACE["Placed by its caller: a selection's or a hold's top start corner"]
 *   PLACE --> DRAW["drawNamePill: fill, mark, text"]
 * ```
 */
import { fontWidths } from "./fontWidths.ts";
import { peerTextColor } from "./peerLabels.ts";
import { cssHex } from "./selectionImage.ts";

/**
 * The chip's sizes in screen pixels: its height and text size (`block-chip-height` 20 and
 * `text-caption` 13), the padding each side, the agent mark's size and the gap after it.
 */
export const NAME_PILL = Object.freeze({ height: 20, text: 13, padding: 8, mark: 14, gap: 4 });

/**
 * The 2D context calls a chip is drawn with: a page's context or a test's stand-in.
 */
export type NamePillContext = Pick<
  CanvasRenderingContext2D,
  | "font"
  | "textBaseline"
  | "textAlign"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "beginPath"
  | "roundRect"
  | "rect"
  | "arc"
  | "moveTo"
  | "lineTo"
  | "fill"
  | "stroke"
  | "fillText"
>;

/**
 * How many pixels a chip is raised to clear a header under it: `raise` when it is a number past
 * zero, else none, so a value that is no number never moves a chip to NaN.
 */
export function chipRaise(raise: number | undefined): number {
  return raise !== undefined && Number.isFinite(raise) && raise > 0 ? raise : 0;
}

/**
 * How wide a chip for `label` is in `font`: its text measured from the typeface's kept widths,
 * the padding each side, and the agent mark with its gap for an agent.
 */
export function namePillWidth(label: string, font: string, agent: boolean): number {
  const widthOf = fontWidths(font);
  let text = 0;
  for (const character of label) {
    const width = widthOf(character, true, NAME_PILL.text) * NAME_PILL.text;
    if (Number.isFinite(width) && width > 0) text += width;
  }
  const mark = agent ? NAME_PILL.mark + NAME_PILL.gap : 0;
  return Math.ceil(text) + NAME_PILL.padding * 2 + mark;
}

/**
 * Draws a chip for `label` with its top start corner at (`x`, `y`) on screen, `width` wide, in
 * `color` with the text color that reads on it, the agent mark first for an agent.
 */
export function drawNamePill(
  context: NamePillContext,
  pill: { readonly x: number; readonly y: number; readonly width: number },
  look: { readonly label: string; readonly color: number; readonly agent: boolean },
  font: string,
): void {
  const { height, padding, text } = NAME_PILL;
  context.fillStyle = cssHex(look.color);
  context.beginPath();
  context.roundRect(pill.x, pill.y, pill.width, height, height / 2);
  context.fill();
  const ink = cssHex(peerTextColor(look.color));
  let start = pill.x + padding;
  if (look.agent) {
    drawAgentMark(context, start, pill.y + (height - NAME_PILL.mark) / 2, ink);
    start += NAME_PILL.mark + NAME_PILL.gap;
  }
  context.font = `500 ${text}px ${font}`;
  context.textBaseline = "middle";
  context.textAlign = "left";
  context.fillStyle = ink;
  context.fillText(look.label, start, pill.y + height / 2);
}

/**
 * The agent mark (#1809): a robot's head, a rounded square with two eyes and an antenna, filling
 * a NAME_PILL.mark square whose top left corner is at (`x`, `y`), stroked in `ink`.
 */
export function drawAgentMark(context: NamePillContext, x: number, y: number, ink: string): void {
  const size = NAME_PILL.mark;
  const unit = size / 14;
  context.strokeStyle = ink;
  context.fillStyle = ink;
  context.lineWidth = 1.5 * unit;
  // The head.
  context.beginPath();
  context.roundRect(x + 2 * unit, y + 4 * unit, 10 * unit, 8 * unit, 2 * unit);
  context.stroke();
  // The antenna.
  context.beginPath();
  context.moveTo(x + 7 * unit, y + 4 * unit);
  context.lineTo(x + 7 * unit, y + 1.5 * unit);
  context.stroke();
  // The eyes.
  context.beginPath();
  context.arc(x + 5 * unit, y + 8 * unit, 1.2 * unit, 0, Math.PI * 2);
  context.moveTo(x + 10.2 * unit, y + 8 * unit);
  context.arc(x + 9 * unit, y + 8 * unit, 1.2 * unit, 0, Math.PI * 2);
  context.fill();
}
