/**
 * @module
 * The play glyph on a link card shown as an embed (#182, ADR-0270): where the card layer draws it
 * and when a press on it plays the video. The card layer takes no pointer events, so the scene
 * answers a press on the glyph itself, as it answers one on a note's chevron (#777).
 *
 * The glyph is a disc in the middle of the card, `PLAY_GLYPH_SIZE` board units across, with its
 * target grown to at least `PLAY_TARGET_MIN` units, and never larger than half the card's shorter
 * side, so a small card keeps most of its picture to press for selecting and moving. It is shown,
 * and takes a press, only on a card in embed view that the card layer draws; every other press on
 * the card selects or moves it as before.
 *
 * ```mermaid
 * flowchart LR
 *   P["Left press"] --> L{"Cards drawn?"}
 *   L -->|no| G["A gesture, as before"]
 *   L -->|yes| T{"Top block a link card<br/>in embed view,<br/>press on its glyph?"}
 *   T -->|no| G
 *   T -->|yes| C["app.embed.activate"]
 * ```
 */
import { PLAY_GLYPH_SIZE, playGlyphDiameter } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";

export { PLAY_GLYPH_SIZE, playGlyphDiameter };

/**
 * The least a press target is across, in board units.
 */
export const PLAY_TARGET_MIN = 48;

/**
 * The glyph's target on the board for a card drawn at `rect`: a square at its middle, the disc's
 * size but no less than `PLAY_TARGET_MIN`. Null for a card with a size that is not a size, or too
 * small to hold a target at all.
 */
export function playGlyphRect(rect: Rect): Rect | null {
  const sized = [rect.x, rect.y].every(Number.isFinite);
  const side = playGlyphDiameter(rect.w, rect.h);
  if (!sized || side < PLAY_TARGET_MIN / 2) return null;
  const target = Math.max(PLAY_TARGET_MIN, side);
  if (target > rect.w || target > rect.h) return null;
  return {
    x: rect.x + (rect.w - target) / 2,
    y: rect.y + (rect.h - target) / 2,
    w: target,
    h: target,
  };
}

/**
 * Whether a board point, already turned back into the card's own frame, presses the glyph of a
 * card drawn at `rect`. An edge of the target counts, as the browser counts it.
 */
export function pressesPlayGlyph(rect: Rect, point: Point): boolean {
  const target = playGlyphRect(rect);
  if (target === null || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  return point.x >= target.x && point.x <= target.x + target.w && point.y >= target.y &&
    point.y <= target.y + target.h;
}
