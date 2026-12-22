/**
 * @module
 * What the skip links do on the board's screen (design specification 4.19, #1731), each a
 * registered view command so an agent and the palette reach them as the first Tab stops do: the
 * keyboard to the board, and to the first block in reading order with it selected and in view. A
 * board with no block, or one that cannot take the keyboard, is a `PageCommandError` naming why.
 * `pageCommands.ts` holds them with every other view command's handler.
 */
import { BOARD_STOP, focusBoard } from "./boardFocus.ts";
import { translate } from "./language.ts";
import { PageCommandError } from "./pageCommands/pageCommands.ts";
import { type ViewHandler } from "./pageCommands/pageCommandTypes.ts";
import { firstBlockOf } from "./regionSkips.ts";

/**
 * The skip commands by name.
 */
type RegionCommand = "app.region.board" | "app.region.first_block";

/**
 * Whether the board's own stop is drawn, so the keyboard can go to it.
 */
function canTakeKeyboard(): boolean {
  return document.querySelector(`[${BOARD_STOP}]`) !== null;
}

/**
 * Gives the keyboard to the board's own stop, refusing by name when none is drawn.
 */
function keyboardToTheBoard(): void {
  if (!focusBoard()) throw new PageCommandError(translate("skip.boardAbsent"));
}

/**
 * The skip commands' handlers.
 */
export const REGION_VIEW_HANDLERS: Readonly<Record<RegionCommand, ViewHandler>> = {
  "app.region.board": { run: () => keyboardToTheBoard() },
  "app.region.first_block": {
    run: (_, port) => {
      // Nothing changes behind a refusal: the board must be able to take the keyboard first, and
      // an empty board still gets the keyboard, with the reason said.
      if (!canTakeKeyboard()) throw new PageCommandError(translate("skip.boardAbsent"));
      const first = firstBlockOf(port.selectionSource().items());
      if (first === null) {
        keyboardToTheBoard();
        throw new PageCommandError(translate("skip.noBlocks"));
      }
      port.select([first]);
      // The block is shown the least that brings it on screen; one already in view moves nothing.
      port.showBlocks([first]);
      keyboardToTheBoard();
    },
  },
};
