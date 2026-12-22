/**
 * @module
 * The stamp tool's choices (#1310, ADR-0330): the Stamp flyout on the tool rail, as the reference
 * whiteboard's, with every stamp as a tile, its glyph over its words, in three groups: votes (a
 * thumbs up or down, a +1), marks (a check, a cross, a heart, a star, a question and an exclamation
 * mark) and numbers (1 to 9). Each choice is a stamp's name, the id the rail remembers as the
 * slot's last choice, so K picks the stamp tool with it again, and each click with the tool places
 * a stamp of that choice, by `board.block.add` with its stamp in its style.
 */
import { type Stamp, STAMPS } from "@notorious/model/blocks";
import { DEFAULT_STAMP, isStamp } from "./stampDefinition.ts";
import type { BlockStyle } from "@notorious/model/blocks";
import type { ToolVariant } from "@notorious/app/plugin";
import { translate, worded } from "./stampsWords.ts";
import { STAMP_GROUP_WORDS, STAMP_LOOKS, stampIcon, stampValues } from "./stampLooks.ts";

/**
 * One stamp as a tile of the flyout, in its group's section.
 */
function stampChoice(stamp: Stamp): ToolVariant {
  const look = STAMP_LOOKS[stamp];
  return worded<ToolVariant>(look.words, {
    id: stamp,
    icon: stampIcon(stamp),
    tile: true,
    // The section's words are read when the flyout is drawn, in the language shown then.
    get section() {
      return translate(STAMP_GROUP_WORDS[look.group]);
    },
  }, stampValues(stamp));
}

/**
 * The Stamp flyout's choices, every stamp in `STAMPS`' order.
 */
export const STAMP_CHOICES: readonly ToolVariant[] = Object.freeze(STAMPS.map(stampChoice));

/**
 * The stamp a choice of the flyout names: its own for a stamp's name, the default for no choice
 * or anything else, so a remembered choice a later build removed places a thumbs up.
 */
export function chosenStamp(variant: string | undefined): Stamp {
  return isStamp(variant) ? variant : DEFAULT_STAMP;
}

/**
 * The style a stamp the tool places starts with for the choice in use.
 */
export function stampStyleFor(variant: string | undefined): BlockStyle {
  return { stamp: chosenStamp(variant) };
}
