/**
 * @module
 * The boards of 10,000 blocks of one kind each, which the performance probe pans and zooms beside
 * the largest one (#1819, rubric R13): text, notes, frames, board links, images, drawings,
 * diagrams, mind maps, comments, groups, shapes (the 21 basic outlines), link cards for web pages and
 * the alpha board, every kind of the alpha at once. Each is held to its own budget,
 * `canvas.pan-zoom.<kind>.fps` (60 frames a second at the lowest second; the alpha board, which holds
 * every kind at once, is held to the largest board's `canvas.pan-zoom.fps`), the way the stickies,
 * shapes, link cards and links already are. A board is measured only once its story exists in the
 * build (`canvas-board--largest-<kind>-board`), so the list can name every kind before the stories
 * do: a kind with no story reads null in the report and fails nothing. This module holds no import
 * of the probe, so the probe can list them.
 */

/**
 * One kind's board: the words its entry, story and budget are made from.
 */
interface KindBoardName {
  /**
   * The report entry, camel case.
   */
  readonly entry: string;
  /**
   * The same words in kebab case, as the story's id and the budget's id spell them.
   */
  readonly words: string;
  /**
   * Set for the board with a comment pin on each block, whose reading counts only when the pins
   * were drawn (pinsDrawn.ts).
   */
  readonly pins?: true;
  /**
   * The budget the board is held to when it is not `canvas.pan-zoom.<words>.fps`: the alpha board,
   * every kind at once, is held to the largest board's own `canvas.pan-zoom.fps`.
   */
  readonly budget?: string;
}

/**
 * The kinds that have a board, in the order the probe opens them.
 */
export const KIND_BOARD_NAMES: readonly KindBoardName[] = Object.freeze([
  { entry: "text", words: "text" },
  { entry: "note", words: "note" },
  { entry: "frame", words: "frame" },
  { entry: "boardLink", words: "board-link" },
  { entry: "image", words: "image" },
  { entry: "drawing", words: "drawing" },
  { entry: "diagram", words: "diagram" },
  { entry: "mindMap", words: "mind-map" },
  { entry: "comment", words: "comment", pins: true },
  { entry: "group", words: "group" },
  { entry: "shape", words: "shape" },
  { entry: "linkCard", words: "link-card" },
  { entry: "alpha", words: "alpha", budget: "canvas.pan-zoom.fps" },
]);

/**
 * The fewest blocks a reading of a kind's board counts at.
 */
export const KIND_BOARD_BLOCKS = 10_000;

/**
 * The story of a kind's board.
 */
export function kindBoardStory(words: string): string {
  return `canvas-board--largest-${words}-board`;
}

/**
 * The budget a kind's board is held to.
 */
export function kindBoardBudget(words: string): string {
  return `canvas.pan-zoom.${words}.fps`;
}

/**
 * A kind's board as the probe lists it: its report entry, story, budget and the fewest blocks a
 * reading counts at.
 */
export interface KindBoard {
  readonly entry: string;
  readonly story: string;
  readonly budget: string;
  readonly minimumBlocks: number;
  readonly pins?: true;
}

/**
 * Every kind's board as the probe lists it.
 */
export const KIND_BOARDS: readonly KindBoard[] = Object.freeze(
  KIND_BOARD_NAMES.map((name): KindBoard =>
    Object.freeze({
      entry: name.entry,
      story: kindBoardStory(name.words),
      budget: name.budget ?? kindBoardBudget(name.words),
      minimumBlocks: KIND_BOARD_BLOCKS,
      ...(name.pins === true ? { pins: true as const } : {}),
    })
  ),
);

/**
 * The comment pin layer read at smaller boards beside the one of 10,000 (#2926): 1,000 pins, where
 * all of them are in view and more than the layer draws one by one, and 100, as a busy review looks.
 * Each is held to the comment board's own budget, `canvas.pan-zoom.comment.fps`, and counts with
 * as many blocks as it names, so a reading is of that many pins.
 */
export const COMMENT_PIN_BOARDS: readonly KindBoard[] = Object.freeze([
  Object.freeze({
    entry: "comment1000",
    story: "canvas-board--thousand-comment-board",
    budget: kindBoardBudget("comment"),
    minimumBlocks: 1_000,
    pins: true as const,
  }),
  Object.freeze({
    entry: "comment100",
    story: "canvas-board--hundred-comment-board",
    budget: kindBoardBudget("comment"),
    minimumBlocks: 100,
    pins: true as const,
  }),
]);

/**
 * Every board of a kind and every board of pins the probe reads beside the largest one, in the order
 * it opens them.
 */
export const KIND_BOARD_LIST: readonly KindBoard[] = Object.freeze([
  ...KIND_BOARDS,
  ...COMMENT_PIN_BOARDS,
]);
