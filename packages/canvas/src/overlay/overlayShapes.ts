/**
 * @module
 *
 * The shapes the overlay draws for a selection and a hover, worked out in board space before they are drawn.
 */
import type { Rect } from "../camera.ts";
import { type OverlayConnectors } from "../overlayConnectors.ts";
import { boundsOf } from "../selectionGeometry.ts";
import type { OverlayTokens, Translucent } from "../sceneTheme.ts";
import { FALLBACK_OVERLAY } from "../sceneThemeFallback.ts";
import { type DotLook } from "../quickCreateMarks.ts";
import type {
  HoverInput,
  OverlayFrame,
  OverlayHover,
  OverlayStyle,
  SelectionInput,
} from "./overlayTypes.ts";

/**
 * A translucent token as a CSS color, at `share` of its own opacity.
 */
export function translucentColor(fill: Translucent, share = 1): string {
  return cssColor(fill.color, fill.alpha * share);
}

/**
 * The marks a style draws with, the light theme's when it names none.
 */
export function marksOf(style: OverlayStyle): OverlayTokens {
  return style.marks ?? FALLBACK_OVERLAY;
}

/**
 * A region's fill, from one of the selection fill tokens, and its line in the selection blue.
 */
export function regionColors(
  style: OverlayStyle,
  fill: "selectionFill" | "selectionFillStrong",
): { readonly fill: string; readonly line: string } {
  return { fill: translucentColor(marksOf(style)[fill]), line: cssColor(style.selection) };
}

/**
 * A mind map node's plus circles' look (#1902): `connection-dot-hover-size` discs in the card's
 * color with a 1 pixel `border` edge and the plus in `muted-foreground`.
 */
export function plusLook(style: OverlayStyle): DotLook {
  const marks = marksOf(style);
  return {
    fill: cardInk(style),
    edge: cssColor(style.border ?? style.guide),
    ink: cssColor(style.muted ?? style.lockInk),
    size: marks.dotSizeHover,
    hoverSize: marks.dotSizeHover,
  };
}

/**
 * The connection dots' look (4.14): the selection blue with a card edge, the plus in
 * `selection-foreground`, at the dot sizes.
 */
export function dotLook(style: OverlayStyle): DotLook {
  const marks = marksOf(style);
  return {
    fill: cssColor(style.selection),
    edge: cardInk(style),
    ink: cssColor(marks.selectionForeground),
    size: marks.dotSize,
    hoverSize: marks.dotSizeHover,
  };
}

/**
 * The ink drawn on a pill of the guide color: the card's color.
 */
export function cardInk(style: OverlayStyle): string {
  return cssColor(style.card ?? style.lockFill);
}

/**
 * An opacity held between 0 and 1, and 1 when absent or not a number.
 */
export function clampAlpha(alpha: number | undefined): number {
  if (alpha === undefined || Number.isNaN(alpha)) return 1;
  return Math.min(1, Math.max(0, alpha));
}

/**
 * The radius of a drawn handle's path, in screen pixels, for a handle `size` across: with its one
 * pixel stroke centered on the path, the circle is `size` across.
 */
export function handleRadius(size: number): number {
  return Number.isFinite(size) ? Math.max(0.5, (size - 1) / 2) : 0.5;
}

/**
 * The most selected blocks outlined one by one; a larger selection on screen shows only its box,
 * so selecting everything on a large board keeps every frame cheap.
 */
export const MAX_OUTLINES = 2_000;

/**
 * The selection's part of a frame, as the reference whiteboard draws it (#99): at rest, a line on
 * each selected block's edge on screen (none past MAX_OUTLINES), the box around two or more, and
 * the handles; while blocks move or an add tool draws a box, nothing; while they are resized, the
 * box's line alone; while a marquee
 * grows, the blocks it takes, without the box or handles.
 */
export function selectionShapes(
  input: SelectionInput,
): Pick<OverlayFrame, "outlines" | "box" | "handles"> {
  const { gesture, selected } = input;
  const bounds = input.bounds === undefined ? boundsOf(selected) ?? null : input.bounds;
  const hidden = gesture === "move" || gesture === "resize" || gesture === "draw";
  const box = gesture === "resize" || (gesture === null && selected.length > 1) ? bounds : null;
  const handles = gesture === null && input.handlesAllowed && bounds !== null
    ? input.handlesOf(bounds)
    : [];
  return { outlines: hidden ? [] : outlinesOnScreen(selected, input.view), box, handles };
}

/**
 * The selected blocks to outline one by one: those that overlap `view`, and none when more than
 * `limit` do, which leaves the box alone to show a very large selection.
 */
export function outlinesOnScreen(
  selected: readonly Rect[],
  view: Rect,
  limit = MAX_OUTLINES,
): readonly Rect[] {
  const shown: Rect[] = [];
  for (const rect of selected) {
    const onScreen = rect.x <= view.x + view.w && rect.x + rect.w >= view.x &&
      rect.y <= view.y + view.h && rect.y + rect.h >= view.y;
    if (!onScreen) continue;
    if (shown.length >= limit) return [];
    shown.push(rect);
  }
  return shown;
}

/**
 * The outline of the block under the pointer (#99): a full line on its edge, two pixels on a
 * frame and one on a card, in the selection blue or in the color of whoever else holds it; none
 * for a selected or edited block, with another tool, or on a kind that is not outlined on hover
 * (a sticky, ADR-0442) unless someone else holds it.
 */
export function hoverShape(input: HoverInput): OverlayHover | null {
  if (input.rect === undefined || input.selected || input.edited || !input.selectTool) {
    return null;
  }
  // A kind that is not outlined (a sticky) is still outlined in the color of whoever holds it.
  if (input.rules?.hoverOutline === false && input.holderColor === null) return null;
  return {
    rect: input.rect,
    width: input.container === true || input.rules?.layer === 0 ? 2 : 1,
    color: input.holderColor ?? input.selection,
    // A group is marked by its dashed box (G3).
    ...(input.rules?.gathers === true ? { dashed: true } : {}),
  };
}

/**
 * A 0xRRGGBB number as a CSS color, with an optional opacity.
 */
export function cssColor(color: number, alpha = 1): string {
  // The largest 0xRRGGBB number, written as a power so no color is spelled out here.
  const value = Number.isFinite(color) ? Math.min(2 ** 24 - 1, Math.max(0, Math.round(color))) : 0;
  const red = (value >> 16) & 255, green = (value >> 8) & 255, blue = value & 255;
  const opacity = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  return `rgba(${red}, ${green}, ${blue}, ${opacity})`;
}

/**
 * A name cut to at most 80 code units, never through a character made of two.
 */
export function shortName(name: string): string {
  let cut = "";
  for (const character of typeof name === "string" ? name : "") {
    if (cut.length + character.length > 80) break;
    cut += character;
  }
  return cut;
}

/**
 * Whether a frame draws nothing at all.
 */
export function emptyFrame(frame: OverlayFrame): boolean {
  return frame.outlines.length === 0 && frame.box === null && frame.handles.length === 0 &&
    frame.hover === null && frame.marquee === null && frame.guides.length === 0 &&
    (frame.spacing ?? []).length === 0 && (frame.sizes ?? []).length === 0 &&
    frame.dropTarget === null && (frame.crossed ?? []).length === 0 && frame.halo === undefined &&
    frame.locks.length === 0 && (frame.copies ?? []).length === 0 &&
    (frame.badges ?? []).length === 0 && (frame.linkBadges ?? []).length === 0 &&
    (frame.foldBadges ?? []).length === 0 && (frame.statusChips ?? []).length === 0 &&
    (frame.reactionRows ?? []).length === 0 && frame.difference === undefined &&
    (frame.draft ?? null) === null &&
    (frame.label ?? null) === null && (frame.size ?? null) === null &&
    !hasConnectorMarks(frame.connectors ?? null) &&
    (frame.snapPoints ?? []).length === 0 && (frame.dots ?? []).length === 0 &&
    (frame.ghost ?? null) === null && (frame.entered ?? null) === null &&
    (frame.lasso ?? []).length === 0 && (frame.peerSelections ?? []).length === 0 &&
    (frame.found ?? []).length === 0 && (frame.measures ?? []).length === 0;
}

/**
 * Whether there is a connector to mark: one selected or one under the pointer.
 */
export function hasConnectorMarks(marks: OverlayConnectors | null): marks is OverlayConnectors {
  return marks !== null && (marks.selected.length > 0 || marks.hovered !== null);
}
