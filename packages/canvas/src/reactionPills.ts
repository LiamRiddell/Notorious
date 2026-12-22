/**
 * @module
 * The reactions a block shows (#232, ADR-0184): a row of pills under its bottom left corner, one
 * per emoji, reading the emoji and how many people and agents reacted with it, as the reference
 * whiteboard draws them under a sticky. A pill with the viewer's own reaction is drawn in the
 * selection color; a press on any pill toggles the viewer's own reaction with that emoji; and the
 * pointer resting on one lists who reacted. Pills are drawn in screen pixels, the same size at
 * every zoom, and only on a block wide enough on screen to carry them.
 *
 * ```mermaid
 * flowchart TB
 *   BLOCK["Block with reactions"] --- ROW["Pills: emoji and count, left to right"]
 *   ROW -->|"press"| TOGGLE["board.block.react, on = not mine"]
 *   ROW -->|"pointer rests"| WHO["Tooltip: Ana, Bo and 3 more"]
 * ```
 */
import { hasReacted, type Reaction, type Reactor, reactorsLabel } from "@notorious/model/blocks";
import type { Camera, Rect } from "./camera.ts";
import { BLOCK_CHIP_HEIGHT } from "./blockChip.ts";

/**
 * A block with reactions on screen: where it is drawn (board units) and what people reacted with.
 */
export interface ReactionRow {
  readonly id: string;
  readonly rect: Rect;
  readonly reactions: readonly Reaction[];
  /**
   * Whether the row sits lower, below the count a folded block shows under its bottom edge.
   */
  readonly lowered?: boolean;
}

/**
 * One pill as the screen draws it: the emoji, how many reacted with it, whether the viewer did,
 * the box it is drawn in and who reacted.
 */
export interface ReactionPill {
  readonly id: string;
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
  readonly box: Rect;
  readonly by: readonly Reactor[];
}

/**
 * Which pill the pointer rests on.
 */
export interface ReactionHover {
  readonly id: string;
  readonly emoji: string;
}

/**
 * The colors and font a reaction pill is drawn in, as CSS: a pill's disc and edge, its ink, the
 * same for the viewer's own in the selection color, and the tooltip's ground and ink.
 */
export interface ReactionPillLook {
  readonly fill: string;
  readonly edge: string;
  readonly ink: string;
  readonly mineFill: string;
  readonly mineEdge: string;
  readonly mineInk: string;
  readonly tipFill: string;
  readonly tipInk: string;
  readonly font: string;
}

/**
 * A pill's height on screen, in pixels.
 */
export const REACTION_PILL_HEIGHT = BLOCK_CHIP_HEIGHT;

/**
 * How far under its block's bottom edge the row sits, in pixels.
 */
export const REACTION_ROW_GAP = 4;

/**
 * The gap between two pills of a row, in pixels.
 */
export const REACTION_PILL_GAP = 4;

/**
 * The room a fold count under the same edge takes, which a lowered row clears.
 */
const FOLD_ROOM = 22;

/**
 * The narrowest a block may be on screen and still carry its pills, in pixels.
 */
export const REACTION_MIN_WIDTH = 24;

/**
 * The most rows one frame draws, so a board of thousands of reacted blocks costs a bounded frame.
 */
export const MAX_REACTION_ROWS = 1_000;

/**
 * The largest count a pill spells out; a larger one reads as this with a plus after it.
 */
export const MOST_COUNTED = 99;

/**
 * Widths are worked out from the text without measuring it, so a press finds the pill where it
 * is drawn: the emoji's room, one figure's room and the room either side.
 */
const EMOJI_WIDTH = 18;
const FIGURE_WIDTH = 7;
const SIDE_ROOM = 8;

/**
 * What a pill reads for `count` people: the number, or `99+` past MOST_COUNTED. A count that is no
 * whole number above 0 reads as `1`, since a pill exists only for someone who reacted.
 */
export function reactionCountText(count: number): string {
  if (!Number.isSafeInteger(count) || count <= 0) return "1";
  return count > MOST_COUNTED ? `${MOST_COUNTED}+` : String(count);
}

/**
 * The pills of `row` in screen pixels, left to right from the block's left edge, each marked mine
 * when `self` reacted with it. None for a row whose rectangle is not finite.
 */
export function reactionPills(
  row: ReactionRow,
  camera: Camera,
  self: Reactor | null,
): ReactionPill[] {
  const { x, y, h } = row.rect;
  if (![x, y, h, camera.x, camera.y, camera.zoom].every(Number.isFinite)) return [];
  const left = Math.round((x - camera.x) * camera.zoom);
  const top = Math.round((y + h - camera.y) * camera.zoom) + REACTION_ROW_GAP +
    (row.lowered === true ? FOLD_ROOM : 0);
  const pills: ReactionPill[] = [];
  let at = left;
  for (const { emoji, by } of row.reactions) {
    const width = EMOJI_WIDTH + reactionCountText(by.length).length * FIGURE_WIDTH + SIDE_ROOM * 2;
    pills.push({
      id: row.id,
      emoji,
      count: by.length,
      mine: self !== null && hasReacted(row.reactions, emoji, self),
      box: { x: at, y: top, w: width, h: REACTION_PILL_HEIGHT },
      by,
    });
    at += width + REACTION_PILL_GAP;
  }
  return pills;
}

/**
 * The pill of `rows` at screen point `screen`, the last row first, or undefined. A point that is
 * not finite is on none.
 */
export function reactionPillAt(
  rows: readonly ReactionRow[],
  screen: { readonly x: number; readonly y: number },
  camera: Camera,
  self: Reactor | null,
): ReactionPill | undefined {
  if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return undefined;
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at];
    if (row === undefined) continue;
    for (const pill of reactionPills(row, camera, self)) {
      const { x, y, w, h } = pill.box;
      if (screen.x >= x && screen.x <= x + w && screen.y >= y && screen.y <= y + h) return pill;
    }
  }
  return undefined;
}

/**
 * Draws each row's pills: a rounded pill with the emoji and the count, the viewer's own in the
 * selection color, and under the pill `hover` rests on, who reacted.
 */
export function drawReactionPills(
  context: CanvasRenderingContext2D,
  rows: readonly ReactionRow[],
  look: ReactionPillLook,
  camera: Camera,
  self: Reactor | null,
  hover: ReactionHover | null,
): void {
  if (rows.length === 0) return;
  context.lineWidth = 1;
  context.textBaseline = "middle";
  context.textAlign = "left";
  let tip: ReactionPill | undefined;
  for (const row of rows) {
    for (const pill of reactionPills(row, camera, self)) {
      drawPill(context, pill, look);
      if (hover !== null && hover.id === pill.id && hover.emoji === pill.emoji) tip = pill;
    }
  }
  if (tip !== undefined) drawWho(context, tip, look);
}

/**
 * One pill.
 */
function drawPill(
  context: CanvasRenderingContext2D,
  pill: ReactionPill,
  look: ReactionPillLook,
): void {
  const { x, y, w, h } = pill.box;
  context.beginPath();
  context.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, h / 2);
  context.fillStyle = pill.mine ? look.mineFill : look.fill;
  context.fill();
  context.strokeStyle = pill.mine ? look.mineEdge : look.edge;
  context.stroke();
  context.font = `14px ${look.font}`;
  context.fillStyle = look.ink;
  context.fillText(pill.emoji, x + SIDE_ROOM, y + h / 2 + 1);
  context.font = `600 11px ${look.font}`;
  context.fillStyle = pill.mine ? look.mineInk : look.ink;
  context.fillText(reactionCountText(pill.count), x + SIDE_ROOM + EMOJI_WIDTH, y + h / 2 + 0.5);
}

/**
 * The tooltip under a pill: the names of who reacted, on the inverse ground so it reads on any
 * board.
 */
function drawWho(
  context: CanvasRenderingContext2D,
  pill: ReactionPill,
  look: ReactionPillLook,
): void {
  const words = reactorsLabel(pill.by);
  context.font = `500 12px ${look.font}`;
  const width = Math.ceil(context.measureText(words).width) + 16;
  const x = pill.box.x;
  const y = pill.box.y + pill.box.h + REACTION_PILL_GAP;
  context.beginPath();
  context.roundRect(x, y, width, 24, 6);
  context.fillStyle = look.tipFill;
  context.fill();
  context.fillStyle = look.tipInk;
  context.fillText(words, x + 8, y + 12.5);
}
