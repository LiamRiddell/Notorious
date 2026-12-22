/**
 * @module
 * The board for the sticky's fitted text stories (#106): four stickies of one size, holding 1,
 * 10, 100 and 1,000 words, side by side, so each steps its type down from the one before while
 * all four keep the same height; and below them three stickies of 200 by 160 holding one short
 * word in wide letters each, which must show every letter (#694).
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * How many words each sticky holds, left to right.
 */
export const FIT_WORD_COUNTS: readonly number[] = Object.freeze([
  1,
  10,
  100,
  1_000,
]);

/**
 * The id of the sticky holding `words` words.
 */
export function fitStickyId(words: number): string {
  return `sticky-${words}`;
}

/**
 * The short words in wide letters, each alone on a 200 by 160 sticky (#694): "Ship" was drawn as
 * "Shi" when its fit left out the sticky's border.
 */
export const SHORT_WORDS: readonly string[] = Object.freeze([
  "Ship",
  "WWW",
  "Mm",
]);

/**
 * The id of the sticky holding the short word `word`.
 */
export function shortWordStickyId(word: string): string {
  return `sticky-word-${word.toLowerCase()}`;
}

/**
 * Words for a sticky, as many as asked, a short sentence over and over.
 */
function words(count: number): string {
  const sentence = [
    "Plan",
    "the",
    "launch",
    "with",
    "the",
    "team",
    "and",
    "check",
    "numbers",
  ];
  return Array.from(
    { length: count },
    (_, index) => sentence[index % sentence.length],
  ).join(" ");
}

/**
 * The fitted text board: four stickies of the default size, 60 apart.
 */
export function stickyFitBoard(): HarnessBoard {
  const counted = FIT_WORD_COUNTS.map((count, index) =>
    sticky(fitStickyId(count), index * 280, 0, 220, 200, words(count))
  );
  const short = SHORT_WORDS.map((word, index) =>
    sticky(shortWordStickyId(word), index * 280, 260, 200, 160, word)
  );
  return { blocks: [...counted, ...short], connectors: [], results: [] };
}

/**
 * A sticky with no style of its own, at `x`, `y`, `w` by `h`, holding `text`.
 */
function sticky(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
): SceneBlock {
  return {
    id,
    kind: "sticky",
    x,
    y,
    w,
    h,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}
