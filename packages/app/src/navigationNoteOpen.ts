/**
 * @module
 * What choosing a note in the navigation panel's search does (#3983): opens the board that holds
 * it, and goes to the block when a path already carries a person there. From a board, the board
 * opens as a link to a block does: the board left goes on the way back, and the block is fitted,
 * selected and ringed once the board has loaded (`openAtBlocks`). From Home, or any screen that
 * shows no board, the board opens and the arrival names the block, which the board screen takes
 * as it loads. A note on the board already shown goes to its block through the board's registered
 * `app.view.go_to` command, the route the title bar and the rail use to reach the board's port
 * (`runner` in the board store): the panel closes, then the block is fitted, selected and ringed as a
 * block link on the same board does it, and the view left goes on the way back. A block that has
 * gone is said by the port in its own words. When the board has no port ready yet, the panel stays
 * open and a notice says to choose again in a moment.
 */
import { useAppStore } from "./store/appStore.ts";
import { openAtBlocks, useBoardStore } from "./store/boardStore.ts";
import { translate } from "./language.ts";
import { useNavStore } from "./navStore.ts";
import { navActions } from "./navigation.ts";
import type { NoteRow } from "./navigationNotes.ts";

/**
 * Opens the board of `note` at its block.
 */
export function openNote(note: NoteRow): void {
  const app = useAppStore.getState();
  const document = note.board.documentId;
  if (document === null) return;
  if (app.board?.id === note.board.id) {
    goToHere(document, note.block);
    return;
  }
  if (openAtBlocks(document, [note.block])) {
    useNavStore.getState().closePanel();
    return;
  }
  // Home or Settings: the open is a plain one, which empties the arrival, so the arrival is set
  // once the board is the one shown. The move runs at once (a refusal is said as a notice before
  // it returns), so the arrival is in place before the board screen loads.
  void navActions.switch("board", note.board.id);
  if (useAppStore.getState().board?.id !== note.board.id) return;
  useAppStore.setState({ arrival: { document, camera: null, block: null, blocks: [note.block] } });
}

/**
 * Goes to `block` on the board shown, through the board's own `app.view.go_to` command. The panel
 * closes first; with no board port ready the panel stays and a notice says why.
 */
function goToHere(document: string, block: string): void {
  const runner = useBoardStore.getState().runner;
  if (runner === null) {
    useNavStore.getState().setNotice(translate("navPanel.boardNotReady"));
    return;
  }
  useNavStore.getState().closePanel();
  runner.run({ command: "app.view.go_to", input: { board: document, blocks: [block] } });
}
