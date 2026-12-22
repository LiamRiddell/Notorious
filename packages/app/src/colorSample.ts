/**
 * @module
 * What the eyedropper samples and where it can put it (#220, ADR-0181), with no drawing: the part
 * of a block under the pointer (its border within its width, its text over a line of it, its fill
 * elsewhere), the color that part shows as the block stores it (a palette name stays a name, a
 * custom color its `#rrggbb`, and Auto the color the theme draws for it), and which selected
 * blocks take that color in the field being set, since a sticky takes only its sixteen colors.
 * The page reads the block and the point from the scene and hands them here.
 *
 * ```mermaid
 * flowchart LR
 *   POINT["Block under the pointer, how far inside its edge, over its text"] --> PART["samplePart"]
 *   PART --> COLOR["sampledColor: the stored name, the hex, or Auto as drawn"]
 *   COLOR --> TAKES["takers: the selected blocks whose kind takes it"]
 * ```
 */
import {
  allowsValue,
  blockDefinition,
  customInk,
  declarationOf,
  isHexColor,
  readStyle,
  resolveStyle,
  type StyleField,
} from "@notorious/model/blocks";

/**
 * The parts the eyedropper reads a color from, and the empty board.
 */
export type SamplePart = "border" | "text" | "fill" | "board";

/**
 * The fields the eyedropper sets.
 */
export const DROPPER_FIELDS = Object.freeze(["fill", "border", "textColor"] as const);

/**
 * One field the eyedropper sets.
 */
export type DropperField = (typeof DROPPER_FIELDS)[number];

/**
 * How near the edge, in screen pixels, a border thinner than this is still sampled, so a 1 unit
 * border far out can be picked.
 */
export const BORDER_REACH = 3;

/**
 * Where the pointer is on a block: how far inside its edge in screen pixels, its border's width
 * in board units, the zoom, whether it draws a border, and whether a line of its text is there.
 */
export interface SampleSpot {
  readonly edge: number | undefined;
  readonly borderWidth: number;
  readonly zoom: number;
  readonly drawsBorder: boolean;
  readonly overText: boolean;
}

/**
 * The part of a block the pointer is over: its border within its drawn width (or BORDER_REACH
 * pixels, whichever is more), its text over a line of it, its fill elsewhere.
 */
export function samplePart(spot: SampleSpot): Exclude<SamplePart, "board"> {
  const zoom = Number.isFinite(spot.zoom) && spot.zoom > 0 ? spot.zoom : 1;
  const width = Number.isFinite(spot.borderWidth) && spot.borderWidth > 0 ? spot.borderWidth : 0;
  const reach = Math.max(width * zoom, BORDER_REACH);
  if (spot.drawsBorder && spot.edge !== undefined && spot.edge <= reach) return "border";
  return spot.overText ? "text" : "fill";
}

/**
 * The colors the theme draws for Auto: a palette color's ink by name, and the text color of a
 * card, each `#rrggbb`.
 */
export interface DrawnColors {
  inkOf(paletteName: string): string | undefined;
  readonly text: string;
}

/**
 * A block's style as its kind reads it, with the kind's defaults for what it does not set, or
 * null for a kind this build does not know.
 */
function resolvedStyleOf(kind: string, style: unknown) {
  const definition = blockDefinition(kind);
  return definition === undefined ? null : resolveStyle(definition, readStyle(definition, style));
}

/**
 * The color a part of a block shows, as it stores it: a palette name, `#rrggbb`, or `none`; Auto
 * is the color the theme draws for it (a border in the text color, text in its fill's ink).
 * Undefined for a kind this build does not know or a part it does not draw.
 */
export function sampledColor(
  block: { readonly kind: string; readonly style: unknown },
  part: Exclude<SamplePart, "board">,
  drawn: DrawnColors,
): string | undefined {
  const style = resolvedStyleOf(block.kind, block.style);
  if (style === null) return undefined;
  const fill = typeof style.fill === "string" ? style.fill : undefined;
  const field: StyleField = part === "text" ? "textColor" : part;
  const value = style[field];
  if (typeof value !== "string") return part === "text" ? inkOn(fill, drawn) : undefined;
  if (value !== "auto") return value;
  return part === "text" ? inkOn(fill, drawn) : drawn.text;
}

/**
 * The text color the theme draws on a fill: a palette color's ink, black or white on a custom
 * color, and the card's text color on none.
 */
function inkOn(fill: string | undefined, drawn: DrawnColors): string {
  if (fill === undefined || fill === "none") return drawn.text;
  if (isHexColor(fill)) return customInk(fill);
  return drawn.inkOf(fill) ?? drawn.text;
}

/**
 * The blocks of `blocks` whose kind takes `color` in `field`: a sticky takes only its sixteen
 * colors, a field a kind does not declare takes nothing.
 */
export function takers(
  blocks: readonly { readonly id: string; readonly kind: string }[],
  field: DropperField,
  color: string,
): string[] {
  return blocks.flatMap((block) => {
    const definition = blockDefinition(block.kind);
    const declaration = definition === undefined
      ? undefined
      : declarationOf(definition.style, field);
    return declaration !== undefined && allowsValue(declaration, color) ? [block.id] : [];
  });
}

/**
 * Whether the point (`x`, `y`) in the page's pixels is over a line of text inside `card`: a box a
 * text node of it is drawn in holds the point. False for anything else.
 */
export function textUnder(card: Element | null, x: number, y: number): boolean {
  if (card === null) return false;
  const document = card.ownerDocument;
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.textContent ?? "").trim() === "") continue;
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true;
    }
  }
  return false;
}
