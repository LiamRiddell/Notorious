/**
 * @module
 * The words of `board.block.resize`, kept apart so the table of commands stays within its size.
 */

/**
 * What `board.block.resize` tells an agent, a note's height included: it is a minimum, so a height
 * at least as tall as the text shows all of it, and it is not the text's own height.
 */
export const RESIZE_DESCRIPTION =
  "Sets a block's width and height. A group scales every block in it, their places and sizes, " +
  "about its top left corner, each no smaller than its kind allows; text inside keeps its size. " +
  "A note's height is a minimum: the note is drawn at the larger of it and its text's height, so " +
  "set a height at least as tall as the text to show it all. It is not the text's own height, " +
  "which only a person's Fit height to content stores, and a taller one leaves room under the text.";
