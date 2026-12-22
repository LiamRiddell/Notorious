/**
 * @module
 * Keeping a placeholder's words inside its box (#3025): the cut is the canvas's shared
 * `fitLineToWidth` (`fitLine.ts`), which a link card's title at the middle level uses too (#1838);
 * this module keeps the placeholder's names for it.
 */
export { characterWidth, fitLineToWidth as fitPlaceholderWords } from "@notorious/canvas/plugin";
