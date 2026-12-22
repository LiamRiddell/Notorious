/**
 * @module
 * What each stamp looks like in the interface (#1310, ADR-0330): its words, as a message, and its
 * glyph in the rail's flyout and the toolbar's Stamp menu, grouped as the reference whiteboard
 * groups them: votes, marks and numbers. The glyphs are Material Symbols from the app's own map
 * (`packages/ui/icons`), registered with the kit as `ms:` symbols once, when this module loads, as
 * the text controls' glyphs are (shared/textIcons.ts). The board draws the stamp itself as its
 * emoji or its label on a disc (`stampFace` in the model); the glyph only names it in a list.
 */
import { type Stamp, STAMPS } from "@notorious/model/blocks";
import { iconPath } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import type { StampsWordId } from "./stampsWords.ts";

/**
 * The groups the stamps are listed in, in the flyout's order.
 */
export type StampGroup = "votes" | "marks" | "numbers";

/**
 * One stamp's words, its group and the Material symbol its glyph is drawn from, with the app's
 * name of that drawing.
 */
export interface StampLook {
  readonly words: StampsWordId;
  readonly group: StampGroup;
  readonly symbol: string;
  readonly drawing: string;
}

/**
 * A numbered stamp's look: a figure in a circle.
 */
function numbered(digit: number): StampLook {
  return Object.freeze({
    words: "stamp.number",
    group: "numbers",
    symbol: `counter_${digit}`,
    drawing: `counter-${digit}`,
  });
}

/**
 * Every stamp's look, by name.
 */
export const STAMP_LOOKS: { readonly [Name in Stamp]: StampLook } = Object.freeze({
  thumbs_up: { words: "stamp.thumbsUp", group: "votes", symbol: "thumb_up", drawing: "thumbs-up" },
  thumbs_down: {
    words: "stamp.thumbsDown",
    group: "votes",
    symbol: "thumb_down",
    drawing: "thumbs-down",
  },
  plus_one: {
    words: "stamp.plusOne",
    group: "votes",
    symbol: "exposure_plus_1",
    drawing: "plus-one",
  },
  check: { words: "stamp.check", group: "marks", symbol: "check_circle", drawing: "circle-check" },
  cross: { words: "stamp.cross", group: "marks", symbol: "cancel", drawing: "circle-x" },
  heart: { words: "stamp.heart", group: "marks", symbol: "favorite", drawing: "heart" },
  star: { words: "stamp.star", group: "marks", symbol: "star", drawing: "star" },
  question: {
    words: "stamp.question",
    group: "marks",
    symbol: "help",
    drawing: "circle-question-mark",
  },
  exclamation: {
    words: "stamp.exclamation",
    group: "marks",
    symbol: "error",
    drawing: "circle-alert",
  },
  number_1: numbered(1),
  number_2: numbered(2),
  number_3: numbered(3),
  number_4: numbered(4),
  number_5: numbered(5),
  number_6: numbered(6),
  number_7: numbered(7),
  number_8: numbered(8),
  number_9: numbered(9),
});

/**
 * The words of a group's caption in the flyout and the menu.
 */
export const STAMP_GROUP_WORDS: { readonly [Group in StampGroup]: StampsWordId } = Object.freeze({
  votes: "stamp.group.votes",
  marks: "stamp.group.marks",
  numbers: "stamp.group.numbers",
});

/**
 * The figure a numbered stamp's words take, and nothing for the rest.
 */
export function stampValues(stamp: Stamp): { readonly number: string } | undefined {
  return STAMP_LOOKS[stamp].group === "numbers"
    ? { number: stamp.slice("number_".length) }
    : undefined;
}

/**
 * The kit icon name of a stamp's glyph.
 */
export function stampIcon(stamp: Stamp): string {
  return `ms:${STAMP_LOOKS[stamp].symbol}`;
}

/**
 * Registers every stamp's glyph with the kit; the kit keeps the first drawing for a name, so a
 * second call adds nothing. A glyph the map has no drawing for is left out, and the kit draws its
 * dashed square for it rather than failing.
 */
export function registerStampIcons(): number {
  const drawings: Record<string, string> = {};
  for (const stamp of STAMPS) {
    const look = STAMP_LOOKS[stamp];
    const path = iconPath(look.drawing);
    if (path !== null) drawings[look.symbol] = path;
  }
  return Nui.Icon.register(drawings);
}

registerStampIcons();
