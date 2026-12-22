/**
 * @module
 * A plugin's editor on the board (ADR-0389): the part a plugin hands the page when it edits parts
 * of its kind's blocks where they sit, as the tables plugin edits a table's cells. The board makes
 * one for each open board from the composed plugin that has one (`makeBoardEditor`) and tells it
 * what the board does: a press on a block, the selection changing, a patch, the zoom, a press
 * away, closing. While the editor holds something, the board's keys reach it first (`key`), so a
 * spreadsheet's keys move between cells instead of moving the selection; a key it does not take
 * runs the board's own. The toolbar, the card layer and the kind's view read what it holds through
 * the held cell's contract (`CellSource`, `editing/cellContext.ts`), which the core keeps.
 *
 * While the plugin is off its editor takes no key and no press, and lets go of what it held, so a
 * placeholder card never holds a cell; with no plugin composed the board's editor is
 * `NO_BOARD_EDITOR`, which holds nothing.
 *
 * An editor may also answer for files dragged over its blocks (`dropTarget`: a table's row takes
 * the files dropped on it) and run its plugin's view commands on this board (`command`, reached
 * through the port's `editorCommand`), ADR-0400. What it opens and keeps goes through its host
 * (`boardFiles.ts`): the system's Open dialog, the vault's keeping of a file through the core,
 * which reads and refuses each file again in the vault worker's fence, a picture shown from its
 * bytes before the vault serves it, the system's Save dialog, and the core's writing of a row's
 * file outside the vault. While the plugin is off, files dropped on one of its places are taken by
 * the gate, which adds nothing and says why.
 *
 * ```mermaid
 * flowchart LR
 *   PLUGIN["PagePlugin.boardEditor"] -->|"makeBoardEditor, gated by the switch"| BOARD["BoardController"]
 *   KEYS["The board's keys"] -->|"key: taken first"| BOARD
 *   BOARD -->|"pointer, selectionChanged, patched, zoomed, leave, close"| EDITOR["The plugin's editor"]
 *   EDITOR -->|"BoardEditorHost: run, say, pin, reveal, openPopup"| BOARD
 *   EDITOR -->|"CellSource"| VIEWS["Toolbar, card layer, the kind's view"]
 *   DROP["Files dropped on the board"] -->|"dropTarget"| EDITOR
 *   EDITOR -->|"openFiles, storeFile, primePicture, saveDialog, saveRowFile"| BOARD
 * ```
 */
import type { BoardMessage } from "../boardMessage.ts";
import type { BoardScene, Point, SceneBlock } from "@notorious/canvas";
import type { CellBox, RowFile } from "@notorious/model/blocks";
import type {
  BoardDropTarget,
  ChosenFile,
  FileChoice,
  FileSource,
  PrimedPicture,
  RowFileSave,
  SavedFiles,
  SaveDialog,
} from "./boardFiles.ts";
import type { CommandCall } from "../edits.ts";
import type { EditAction } from "../editing/editController/editTypes.ts";
import type { RunOutcome } from "../editing/sessionSender.ts";
import type { CellSource } from "../editing/cellContext.ts";
import type { KeyPress } from "../keyboard/keyPress.ts";
import type { WindowedRows } from "../blocks/shared/windowedRows.ts";

/**
 * What a plugin's editor needs from the board it edits.
 */
export interface BoardEditorHost {
  block(id: string): SceneBlock | undefined;
  /**
   * The rows a block that points at content shows, once its first window has arrived, or
   * undefined: a pointed table's cells are those of its window (#1668).
   */
  pointedRows?(id: string): WindowedRows | undefined;
  /**
   * Whether the board takes no writes now; says why when it does not.
   */
  refusesWrite(): boolean;
  /**
   * Says how to unlock a block locked in place.
   */
  sayLocked(id: string): void;
  /**
   * Holds a block in the card layer at every zoom, its handles hidden, or lets it go with null.
   */
  pin(id: string | null): void;
  selection(): readonly string[];
  select(ids: readonly string[]): void;
  /**
   * Ends any edit of a block's text or a line's label, so one edit is open at a time.
   */
  leaveOtherEdits(): void;
  /**
   * Runs commands on the board as one change, in `group` when one is given.
   */
  run(calls: readonly CommandCall[], group: string | null): Promise<RunOutcome>;
  /**
   * The change the last patch the page applied brought the board to.
   */
  seq(): number;
  say(message: BoardMessage, action?: EditAction): void;
  copy(text: string): void;
  /**
   * The words for a refusal the board made, in the language shown.
   */
  refusal(outcome: { readonly code: string; readonly message: string }): string;
  focusBoard(): void;
  later(callback: () => void, ms: number): () => void;
  frame?(callback: () => void): () => void;
  /**
   * Pans just enough to show a box of the board, in board units.
   */
  reveal?(box: CellBox): void;
  /**
   * Eases the camera so text of `size` board units on block `id` can be read.
   */
  readable?(id: string, size: number): void;
  /**
   * The board's zoom now; 1 where nothing says.
   */
  zoom?(): number;
  /**
   * Opens one of the context toolbar's popups by its id (`popover-<section>.<control>`); a board
   * with no toolbar opens nothing.
   */
  openPopup?(popup: string): void;
  /**
   * Opens the system's Open dialog: the files chosen, read only when the editor asks, or none
   * when the person canceled or no dialog can be shown.
   */
  openFiles?(choice: FileChoice): Promise<readonly FileSource[]>;
  /**
   * Keeps a file in the vault through the core, once by its content: the core reads its kind, its
   * size and its name again in the vault worker's fence and rejects one it does not keep.
   */
  storeFile?(file: ChosenFile): Promise<RowFile>;
  /**
   * Shows a picture from the bytes at hand before the vault serves it, as a table's cover.
   */
  primePicture?(picture: PrimedPicture, bytes: Uint8Array): void;
  /**
   * The system's Save dialog, or null where it cannot be shown now.
   */
  saveDialog?(): SaveDialog | null;
  /**
   * Has the core write one of a row's files at a place the person chose, never replacing a file
   * (`app.table.file.save`).
   */
  saveRowFile?(save: RowFileSave): Promise<SavedFiles>;
}

/**
 * How an edit the board ends from outside the editor ends: a press away from it, or the board
 * closing.
 */
export type BoardEditorLeave = "press-away" | "close";

/**
 * A patch as the editor hears it: the blocks it changed and removed, and whether it loaded the
 * board whole.
 */
export interface BoardEditorPatch {
  readonly seq?: number;
  readonly blocks: readonly { readonly id: string }[];
  readonly removed: readonly string[];
  readonly loaded?: boolean;
}

/**
 * A plugin's editor of one open board: what it holds, as the board's views read it, and what the
 * board tells it.
 */
export interface BoardEditor extends CellSource {
  /**
   * The block it holds in the card layer at every zoom, or null.
   */
  held(): string | null;
  /**
   * A key pressed on the board while no text field has focus: true when the editor took it, so
   * the board's own keys do not run.
   */
  key(press: KeyPress): boolean;
  /**
   * A press on block `id`, selected alone, at board point `at`: true when the editor took it.
   */
  pointer(id: string, at: Point): boolean;
  /**
   * Lets go of what it holds, an edit open ending kept.
   */
  release(): void;
  /**
   * Ends an open edit for `reason`.
   */
  leave(reason: BoardEditorLeave): void;
  selectionChanged(ids: readonly string[]): void;
  patched(patch: BoardEditorPatch): void;
  zoomed(zoom: number): void;
  /**
   * Resolves once every edit that ended has sent what it left.
   */
  settled(): Promise<void>;
  /**
   * The board closes: an open edit sends what was typed, and nothing more opens.
   */
  close(): void;
  /**
   * Files dragged over block `id`, drawn topmost at board point `at`: the place that takes them,
   * or null for the board's own drop.
   */
  dropTarget?(id: string, at: Point): BoardDropTarget | null;
  /**
   * Runs one of its plugin's view commands, its input already read against the command's schema:
   * true when it ran it.
   */
  command?(name: string, input: unknown): boolean;
}

/**
 * Makes a plugin's editor for one open board.
 */
export type BoardEditorPart = (host: BoardEditorHost) => BoardEditor;

/**
 * Runs `callback` before the next frame is drawn: an editor host's `frame`. Answers how to cancel.
 */
export function nextFrame(callback: () => void): () => void {
  const frame = requestAnimationFrame(callback);
  return () => cancelAnimationFrame(frame);
}

/**
 * Pans `scene` just enough to show `box`, in board units: an editor host's `reveal`. Nothing
 * happens with no scene.
 */
export function revealBox(
  scene: Pick<BoardScene, "toScreen" | "reveal"> | null,
  box: CellBox,
): void {
  if (scene === null) return;
  const from = scene.toScreen({ x: box.x, y: box.y });
  const to = scene.toScreen({ x: box.x + box.w, y: box.y + box.h });
  scene.reveal({ x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y });
}

/**
 * Nothing to stop.
 */
const NOTHING = (): void => {};

/**
 * The editor of a board no plugin edits: it holds nothing and takes no key or press.
 */
export const NO_BOARD_EDITOR: BoardEditor = Object.freeze({
  subscribe: () => NOTHING,
  current: () => null,
  drawsFar: () => false,
  attach: NOTHING,
  typed: () => true,
  shown: () => null,
  composing: NOTHING,
  choose: NOTHING,
  fieldKey: () => null,
  held: () => null,
  key: () => false,
  pointer: () => false,
  release: NOTHING,
  leave: NOTHING,
  selectionChanged: NOTHING,
  patched: NOTHING,
  zoomed: NOTHING,
  settled: () => Promise.resolve(),
  close: NOTHING,
});

/**
 * `editor` as the board holds it while its plugin's switch can change: it takes no key, no press
 * and runs no command while `isOn` says the plugin is off, and lets go of what it held as the
 * plugin is turned off (`onChange` tells), so nothing stays held on a placeholder. Files dropped
 * on one of its places while it is off go to `refuseDrop`, which adds nothing and says why, and
 * nothing is outlined. The board's close stops hearing the switch.
 */
export function gatedBoardEditor(
  editor: BoardEditor,
  isOn: () => boolean,
  onChange: (listener: () => void) => () => void,
  refuseDrop: () => void = NOTHING,
): BoardEditor {
  const stop = onChange(() => {
    if (!isOn()) editor.release();
  });
  return Object.freeze({
    ...pickSource(editor),
    held: () => editor.held(),
    key: (press: KeyPress) => isOn() && editor.key(press),
    pointer: (id: string, at: Point) => isOn() && editor.pointer(id, at),
    release: () => editor.release(),
    leave: (reason: BoardEditorLeave) => editor.leave(reason),
    selectionChanged: (ids: readonly string[]) => editor.selectionChanged(ids),
    patched: (patch: BoardEditorPatch) => editor.patched(patch),
    zoomed: (zoom: number) => editor.zoomed(zoom),
    settled: () => editor.settled(),
    close: () => {
      stop();
      editor.close();
    },
    dropTarget: (id: string, at: Point) => {
      const target = editor.dropTarget?.(id, at) ?? null;
      if (target === null || isOn()) return target;
      // A placeholder's place takes the drop, so nothing is added beside it, and says why.
      return { box: null, take: () => Promise.resolve(refuseDrop()) };
    },
    command: (name: string, input: unknown) => isOn() && (editor.command?.(name, input) ?? false),
  });
}

/**
 * The held cell's contract of `editor`, each method calling it, so a class's methods keep `this`.
 */
function pickSource(editor: CellSource): CellSource {
  return {
    subscribe: (listener) => editor.subscribe(listener),
    current: () => editor.current(),
    drawsFar: (id) => editor.drawsFar(id),
    attach: (session, field, surface) => editor.attach(session, field, surface),
    typed: (session, value) => editor.typed(session, value),
    shown: (session) => editor.shown(session),
    composing: (session, composing) => editor.composing(session, composing),
    choose: (session, choice, step) => editor.choose(session, choice, step),
    fieldKey: (session, event, type) => editor.fieldKey(session, event, type),
  };
}
