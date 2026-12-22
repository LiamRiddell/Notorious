/**
 * @module
 * A table's cells over the harness's scene and fake board (#1409), made as the app's board
 * controller makes them: a press on the selected table reaches its cells, the selection and every
 * patch reach them, a cell's typing runs on the fake board in the edit's group, and the scene
 * holds the table in the card layer while a cell is selected, and an edit's zoom to read keeps the
 * table clear of the chrome over the canvas, as the app's does (#1595). A row's files are kept,
 * opened and saved through the story's file parts (ADR-0400). A story drives exactly the code the
 * app runs.
 */
import { messageText } from "../../packages/app/src/boardMessage.ts";
import type { BoardScene } from "@notorious/canvas";
import { TableCells } from "../../packages/plugin-tables/src/tableCells.ts";
import type { EditController } from "../../packages/app/src/editing/editController/editController.ts";
import { type CanvasInsets, readClearOfChrome } from "../../packages/app/src/canvasInsets.ts";
import { currentPlatform } from "../../packages/app/src/keyboard/keyPress.ts";
import { lockedHint } from "../../packages/app/src/lockSelection.ts";
import { fallbackWhenExpected } from "../../packages/validation/errors.ts";
import type { FakeBoard } from "./fakeBoard/fakeBoard.ts";
import type { PointedDatasets } from "./pointedDatasetHarness.ts";
import type { FakeVault } from "./fakeVault.ts";
import { harnessEditorFiles } from "./tableFilesHarness.ts";

/**
 * The cells of a harness's board: told of every press on a table, every selection and every
 * patch, through the fake board's hooks.
 */
export function tableCellsFor(
  scene: BoardScene,
  fake: FakeBoard,
  edits: EditController,
  options: {
    readonly focusBoard: () => void;
    readonly readOnly: boolean;
    /**
     * The chrome over the canvas, which the zoom to read keeps the table clear of.
     */
    readonly insets?: CanvasInsets;
    readonly openPopup?: (popup: string) => void;
    /**
     * The story's vault, which keeps a row's files and shows its pictures.
     */
    readonly vault: FakeVault;
    /**
     * Tables over datasets kept in memory, and the size of the page they are framed in.
     */
    readonly pointed?: PointedDatasets;
    readonly viewport?: () => { readonly width: number; readonly height: number };
  },
): TableCells {
  const cells = new TableCells({
    block: (id) => scene.block(id),
    refusesWrite: () => {
      if (options.readOnly) fake.say("This board is open only to read");
      return options.readOnly;
    },
    sayLocked: () => fake.say(lockedHint(currentPlatform())),
    pin: (id) => scene.setEditing(id),
    selection: () => scene.selection,
    select: (ids) => fake.select(ids),
    leaveOtherEdits: () => edits.leave("switch"),
    // A cell of a table over a dataset is edited in the dataset, as the core's run does (#1668).
    run: (calls, group) =>
      Promise.resolve(
        options.pointed?.run(calls) === true
          ? { ok: true, seq: null }
          : fake.runGroup(calls, group),
      ),
    ...(options.pointed === undefined
      ? {}
      : { pointedRows: (id: string) => options.pointed?.rowsOf(id) }),
    seq: () => fake.seq,
    say: (message, action) => fake.say(messageText(message), action),
    // A clipboard the page may not write to refuses with a DOMException; the copy is skipped.
    copy: (text) =>
      void navigator.clipboard?.writeText(text).catch((error: unknown) =>
        fallbackWhenExpected(error, undefined, DOMException)
      ),
    refusal: (outcome) => outcome.message,
    focusBoard: options.focusBoard,
    later: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    frame: (callback) => {
      const frame = requestAnimationFrame(callback);
      return () => cancelAnimationFrame(frame);
    },
    reveal: (box) => {
      const from = scene.toScreen({ x: box.x, y: box.y });
      const to = scene.toScreen({ x: box.x + box.w, y: box.y + box.h });
      scene.reveal({ x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y });
    },
    readable: (id, size) => readClearOfChrome(scene, options.insets, id, size),
    zoom: () => scene.camera.zoom,
    ...(options.openPopup === undefined ? {} : { openPopup: options.openPopup }),
    ...harnessEditorFiles(options.vault),
  });
  fake.onPointerEdit = (id, at) => cells.pointer(id, at);
  followPointed(scene, fake, cells, options);
  return cells;
}

/**
 * Tells the cells and the tables over datasets of a selection or a camera change: the selected
 * table loads its rows, and a table in view is drawn as the page's driver draws it (#1668).
 */
function followPointed(
  scene: BoardScene,
  fake: FakeBoard,
  cells: TableCells,
  options: Pick<Parameters<typeof tableCellsFor>[3], "pointed" | "viewport">,
): void {
  const framed = (selection: readonly string[]) => {
    const size = options.viewport?.();
    if (size !== undefined) options.pointed?.frame(scene.camera, size, selection);
  };
  fake.onSelectionChanged = (ids) => {
    cells.selectionChanged(ids);
    framed(ids);
  };
  fake.onCamera = (zoom) => {
    cells.zoomed(zoom);
    framed(scene.selection);
  };
}
