/**
 * @module
 * Reads from two pictures of the window how far a dialog's dimming reaches (#4159, #3879): the
 * pixels as they were painted, not the boxes or styles they came from, so a layer that has the
 * right size and paints nothing does not pass.
 */
import type { Picture } from "../../tools/smoke/pictureFile.ts";
import { ScenarioError } from "./gherkin.ts";

/**
 * How far inside the card's left and right edges its rows are read, in pixels: past the rounded
 * corners, and beside the dialog in the middle.
 */
const INSET = 24;

/**
 * The most of its brightness a dimmed pixel keeps. The dialog's scrim leaves 0.6.
 */
const DIMMED_SHARE = 0.8;

/**
 * A box on the page, in pixels.
 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The red, green and blue of `picture` at `x`, `y`, added up.
 */
function brightness(picture: Picture, x: number, y: number): number {
  const at = (y * picture.keptWidth + x) * 4;
  const [red = 0, green = 0, blue = 0] = picture.pixels.subarray(at, at + 3);
  return red + green + blue;
}

/**
 * The rows of `card`, counted from its top edge, that `after` does not show dimmed at both sides
 * compared with `before`. A pixel that was black cannot show a dimming, so its row counts as not
 * dimmed. Throws `scenario.invalid` when the pictures are not two of the same window at full size,
 * or the card is not wholly in them.
 */
export function undimmedRowsOf(before: Picture, after: Picture, card: Box): number[] {
  const left = Math.round(card.x);
  const top = Math.round(card.y);
  const right = Math.round(card.x + card.width);
  const bottom = Math.round(card.y + card.height);
  const alike = before.step === 1 && after.step === 1 && before.width === after.width &&
    before.height === after.height;
  const inside = left >= 0 && top >= 0 && right <= after.width && bottom <= after.height;
  if (!alike || !inside || right - left <= INSET * 2 || bottom <= top) {
    throw new ScenarioError("scenario.invalid", "The pictures do not show the whole card");
  }
  const columns = [left + INSET, right - 1 - INSET];
  const rows: number[] = [];
  for (let y = top; y < bottom; y++) {
    const dimmed = columns.every((x) =>
      brightness(after, x, y) < brightness(before, x, y) * DIMMED_SHARE
    );
    if (!dimmed) rows.push(y - top);
  }
  return rows;
}
