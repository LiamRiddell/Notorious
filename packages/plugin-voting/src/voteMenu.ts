/**
 * @module
 * The main menu's Edit, Dot vote submenu (#1010): start one on the board or in the selected frame,
 * end it to show the counts, or cancel it. Each row runs its `board.vote.*` command; the board
 * says so when a row does not apply (no vote is open, or one already is). The voting plugin adds
 * it to Edit (ADR-0364), so it goes with the plugin.
 */
import {
  commandKey,
  type EditMenuEntry,
  type MenuEntry,
  type MenuRun,
} from "@notorious/app/plugin";
import { translate } from "./votingWords.ts";
import { SELECTED_FRAME } from "./boardVotes.ts";

/**
 * A row that runs a vote command, with the command's key when it has one.
 */
function commandRow(label: string, command: string, run: MenuRun): MenuEntry {
  const kbd = commandKey(command);
  return { label, ...(kbd === undefined ? {} : { kbd }), run: () => run(command) };
}

/**
 * The Dot vote submenu, its rows running through `run`.
 */
export function voteMenuEntry(run: MenuRun): MenuEntry {
  return {
    label: translate("mainMenu.dotVote"),
    items: [
      commandRow(translate("mainMenu.voteBoard"), "board.vote.start", run),
      {
        label: translate("mainMenu.voteFrame"),
        run: () => run("board.vote.start", { scope: SELECTED_FRAME }),
      },
      commandRow(translate("mainMenu.voteEnd"), "board.vote.end", run),
      commandRow(translate("mainMenu.voteCancel"), "board.vote.cancel", run),
    ],
  };
}

/**
 * The Dot vote submenu as the voting plugin hands it to the main menu's Edit.
 */
export const VOTE_MENU: EditMenuEntry = Object.freeze({ entry: voteMenuEntry });
