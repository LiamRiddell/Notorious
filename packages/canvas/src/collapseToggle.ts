/**
 * @module
 * The chevron on a note's header (#777, ADR-0159): where the kit draws it, and when a press there
 * collapses or expands the note. The card layer takes no pointer events, so the scene answers a
 * press on the chevron itself, as it answers one on a fold count (#550).
 *
 * The kit's item header is 56 high: 12 above and below one 32 row. Its toggle is drawn 24 wide,
 * 8 in from the card's left edge, centered in that row, and its target is grown back to the whole
 * 32 by 32 of the row: from 4 to 36 across and 12 to 44 down, in the card's own units, which are
 * board units. The kit shows the toggle while the note is collapsed (it is the way back), selected
 * or edited, and on hover, which the card layer never sees: so the scene takes a press there only
 * when the note is collapsed or selected, where the person can see what they press.
 *
 * ```mermaid
 * flowchart LR
 *   P["Left press"] --> L{"Cards drawn?"}
 *   L -->|no| G["A gesture, as before"]
 *   L -->|yes| T{"Top block a note<br/>collapsed or selected,<br/>press on its chevron?"}
 *   T -->|no| G
 *   T -->|yes| C["board.block.collapse, the other way"]
 * ```
 */
import { containsPoint } from "@notorious/common";
import { unturnPoint } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";

/**
 * The chevron's target in the card's own units, from its top left corner: the kit's 32 header
 * row, 4 in from the left edge (the 24 toggle drawn 8 in, its target 4 wider on each side).
 */
export const COLLAPSE_TOGGLE_TARGET: Rect = Object.freeze({ x: 4, y: 12, w: 32, h: 32 });

/**
 * What the chevron's rule reads of a card: its drawn rectangle (its top left in board units and
 * its size), and whether it is collapsed and selected.
 */
export interface ToggleCard {
  readonly rect: Rect;
  readonly collapsed: boolean;
  readonly selected: boolean;
}

/**
 * Whether the kit shows the chevron on a card the scene can see the state of: while it is
 * collapsed, the way back, and while it is selected.
 */
export function collapseToggleShown(card: Pick<ToggleCard, "collapsed" | "selected">): boolean {
  return card.collapsed || card.selected;
}

/**
 * The chevron's target on the board for a card drawn at `rect`, or null for a card too small to
 * hold it, or with a size that is not a size: then nothing of it is drawn to press.
 */
export function collapseToggleRect(rect: Rect): Rect | null {
  const target = COLLAPSE_TOGGLE_TARGET;
  const sized = [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite);
  if (!sized || rect.w < target.x + target.w || rect.h < target.y + target.h) return null;
  return { x: rect.x + target.x, y: rect.y + target.y, w: target.w, h: target.h };
}

/**
 * Whether a board point, already turned back into the card's own frame, presses the card's
 * chevron: the chevron is shown, the card holds it, and the point is on its target. An edge of
 * the target counts, as the browser counts it.
 */
export function pressesCollapseToggle(card: ToggleCard, point: Point): boolean {
  if (!collapseToggleShown(card)) return false;
  const target = collapseToggleRect(card.rect);
  if (target === null) return false;
  return point.x >= target.x && point.x <= target.x + target.w && point.y >= target.y &&
    point.y <= target.y + target.h;
}

/**
 * The card `id` as the card layer drew it, for the press on its chevron: its drawn rectangle, its
 * block's fold, whether it is selected, and the frame that clips it, if any.
 */
export interface PressedCard {
  readonly rect: Rect;
  readonly selected: boolean;
  readonly clip?: Rect | undefined;
  readonly block: { readonly collapsed: boolean };
}

/**
 * The block and its fold when a board point presses the chevron of `card`, or undefined: its kind
 * has a chevron (`chevron`, left out for a kind with none), the frames that clip the card leave
 * the point showing, and the point, turned back through the card's `rotation`, is on the target.
 * A kind whose chevron shows only while folded takes no press on an open card (#1507).
 */
export function pressedToggle(
  id: string,
  card: PressedCard,
  point: Point,
  chevron: boolean | "folded" | undefined,
  rotation: number | undefined,
): { readonly id: string; readonly collapsed: boolean } | undefined {
  if (chevron === undefined || chevron === false) return undefined;
  if (card.clip !== undefined && !containsPoint(card.clip, point)) return undefined;
  const local = unturnPoint(point, card.rect, rotation);
  const collapsed = card.block.collapsed;
  const toggle = { rect: card.rect, collapsed, selected: chevron === true && card.selected };
  return pressesCollapseToggle(toggle, local) ? { id, collapsed } : undefined;
}
