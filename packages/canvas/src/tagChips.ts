/**
 * @module
 * Where a block's tags sit as chips (#231, ADR-0123): one row along its bottom edge, inside its
 * padding, each chip a pill holding the tag's name in its palette color, left to right in the
 * board's order. A chip too long for the room left is cut with an ellipsis, and a chip with no
 * room at all is left out, so the row never leaves the block. The copied image paints from this
 * layout; the kit's card lays its row out the same way with CSS.
 *
 * ```mermaid
 * flowchart LR
 *   CHIPS["block.chips"] --> MEASURE["Each name's width at 11"]
 *   MEASURE --> FIT{"Room left on the row?"}
 *   FIT -->|"whole"| PLACE["A chip its own width"]
 *   FIT -->|"part"| CUT["A chip cut with an ellipsis"]
 *   FIT -->|"none"| DROP["Left out"]
 * ```
 */
import type { SceneChip } from "./blockSprite/spriteTypes.ts";
import type { CharacterWidth } from "./textFit.ts";
import { BLOCK_CHIP_HEIGHT } from "./blockChip.ts";

/**
 * A chip's height, in board units.
 */
export const CHIP_HEIGHT = BLOCK_CHIP_HEIGHT;

/**
 * A chip's type size, in board units.
 */
export const CHIP_FONT_SIZE = 11;

/**
 * The room either side of a chip's name, in board units.
 */
export const CHIP_PADDING = 8;

/**
 * The gap between two chips, in board units.
 */
export const CHIP_GAP = 4;

/**
 * The room a card's row of chips takes at its bottom, in board units (ADR-0123): a chip 20 high
 * and the gap above it. A sticky's text is fitted in what is left.
 */
export const CHIP_ROW = 28;

/**
 * How far a card's row of chips sits inside its edges, in board units: the kit Sticky's padding
 * of 12 inside its hairline border of 1, the room round a sticky's text.
 */
export const CHIP_INSET = 13;

/**
 * The narrowest a cut chip may be: room for an ellipsis between its paddings.
 */
const NARROWEST_CHIP = CHIP_PADDING * 2 + 12;

/**
 * One chip placed on a block: its tag, its box from the block's top left corner, and the text it
 * shows, cut with an ellipsis when its name did not fit.
 */
export interface PlacedChip {
  readonly chip: SceneChip;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly text: string;
}

/**
 * The width of `text` at the chip's type size.
 */
function textWidth(text: string, measure: CharacterWidth): number {
  let width = 0;
  for (const character of text) width += measure(character, false, CHIP_FONT_SIZE);
  return width;
}

/**
 * `text` cut to fit `room` with an ellipsis after it, whole characters only.
 */
function cutTo(text: string, room: number, measure: CharacterWidth): string {
  const ellipsis = "…";
  let kept = "";
  for (const character of text) {
    if (textWidth(`${kept}${character}${ellipsis}`, measure) > room) break;
    kept += character;
  }
  return `${kept}${ellipsis}`;
}

/**
 * The chips of a block `w` by `h` laid along its bottom edge, `inset` in from its sides and its
 * bottom; none for a block with none or too small to hold one.
 */
export function chipRow(
  chips: readonly SceneChip[] | undefined,
  size: { readonly w: number; readonly h: number },
  inset: number,
  measure: CharacterWidth,
): PlacedChip[] {
  if (chips === undefined || chips.length === 0) return [];
  const y = size.h - inset - CHIP_HEIGHT;
  const end = size.w - inset;
  if (y < 0 || end - inset < NARROWEST_CHIP) return [];
  const placed: PlacedChip[] = [];
  let x = inset;
  for (const chip of chips) {
    const room = end - x;
    if (room < NARROWEST_CHIP) break;
    const whole = textWidth(chip.name, measure) + CHIP_PADDING * 2;
    if (whole <= room) {
      placed.push({ chip, x, y, w: whole, text: chip.name });
      x += whole + CHIP_GAP;
      continue;
    }
    // The last chip that fits at all is cut, and the row ends there.
    placed.push({ chip, x, y, w: room, text: cutTo(chip.name, room - CHIP_PADDING * 2, measure) });
    break;
  }
  return placed;
}
