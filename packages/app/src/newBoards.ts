/**
 * @module
 * Making a new board (S-BOARD-NEW, #2053, ADR-0434 §14). The press on New board shows the new
 * board's screen at once, under its own name, while the core makes it: `usePendingBoard` holds the
 * name, the screen draws the board's empty canvas in its final layout, and the window holds the
 * person's keys and presses (`InputHold`) so none reaches the board left behind or arms one of its
 * tools. When the core has made the board it opens with its name ready to type over, and once its
 * first load is in the held input is played to it. A board the core could not make says why and
 * puts back the board that was shown, dropping what was held; a board the person left meanwhile
 * (Home, another board) is made but not opened over where they went.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Person
 *   participant Page
 *   participant Core
 *   Person->>Page: New board
 *   Page->>Page: pending screen with the new name, input held
 *   Page->>Core: vault.board.create
 *   Core-->>Page: the board
 *   Page->>Page: open it, play the held input once it is loaded
 * ```
 */
import { create } from "zustand";
import { type Template, TEMPLATE_FRAGMENT_ANSWER, TREE_CHANGE } from "@notorious/protocol";
import {
  type ExpectedError,
  FormatError,
  InvalidOperationError,
  isExpected,
} from "@notorious/validation/errors";
import { type Bridge, BridgeError } from "./bridge.ts";
import { parentForNewBoard } from "./boardParent.ts";
import { newItemId } from "./edits.ts";
import { DOM_PLAYER, NEW_BOARD_INPUT } from "./heldInput.ts";
import { sayRefusal } from "./navigation.ts";
import { startingCalls, type StartingPoint } from "./startingPoints.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { TreeChange, TreeEntry } from "./types.ts";
import { freshName } from "./vaultHome/homeHelpers.ts";

/**
 * A board being made: its name and the project it goes in, as the title bar names it.
 */
export interface PendingBoard {
  readonly id: string;
  readonly name: string;
  readonly project: string | null;
  /**
   * The board's document once the core has made it, while it loads; absent before.
   */
  readonly board?: string;
  /**
   * The board's entry in the tree once the core has made it; absent before. The pending `id` is
   * only the screen's own, so a rename of the board being made names this entry (#2053).
   */
  readonly entry?: string;
}

/**
 * The entry a rename of the board shown names: the entry the core made while a board is being made
 * (its pending id is no entry), the shown board's own otherwise, and none while the core has not
 * yet answered, since there is nothing to rename.
 */
export function renameTarget(pending: PendingBoard | null, shown: string | null): string | null {
  if (pending === null) return shown;
  return pending.entry ?? null;
}

/**
 * Renames the board the title shows to `name`: the entry `renameTarget` names. While a board is
 * being made the title shows its pending self, whose id is no entry, so the entry the core made is
 * renamed, or the typed name would go nowhere (#2053); the title then says it at once.
 */
export async function renameShown(
  bridge: Bridge,
  pending: PendingBoard | null,
  shown: string | null,
  name: string,
): Promise<void> {
  const target = renameTarget(pending, shown);
  if (target === null) return;
  const change = await bridge.command("vault.entry.rename", { entry: target, name }, TREE_CHANGE);
  useAppStore.getState().setEntries(change.entries);
  namePending(target, name);
}

/**
 * Names the board being made as it was renamed, so the title says what the person typed at once,
 * while the board still loads. Nothing changes when no board is being made, or another is.
 */
export function namePending(entry: string, name: string): void {
  const { pending } = usePendingBoard.getState();
  if (pending === null || pending.entry !== entry) return;
  usePendingBoard.setState({ pending: { ...pending, name } });
}

/**
 * The longest the window holds input for a board made and not ready, in milliseconds: past it
 * the board's own screen takes input, whatever it holds by then.
 */
export const MAX_HOLD_MS = 15_000;

/**
 * The timer that lets the window's input go past `MAX_HOLD_MS`, while a board made loads.
 */
let holdTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Calls off the hold's bound, as the board is ready or left.
 */
function clearHoldTimer(): void {
  if (holdTimer !== null) clearTimeout(holdTimer);
  holdTimer = null;
}

/**
 * The board being made, or null.
 */
export const usePendingBoard = create<{ readonly pending: PendingBoard | null }>()(() => ({
  pending: null,
}));

/**
 * The failures of making a board the person is told of: the core refused or did not answer, or
 * made none.
 */
const MAKE_FAILURES: readonly ExpectedError[] = [BridgeError, FormatError, InvalidOperationError];

/**
 * Makes a project called `name` at the top and answers its id (null when the core made none),
 * for the Unfiled project a board needs when its place names no project (ADR-0186).
 */
export async function makeProject(bridge: Bridge, name: string): Promise<string | null> {
  const change = await bridge.command("vault.project.create", { name }, TREE_CHANGE);
  useAppStore.getState().setEntries(change.entries);
  return change.created;
}

/**
 * Shows the new board's screen under `name` at once and holds the person's input, then makes the
 * board with `make`; opens the board made, or says why there is none and puts back what was shown.
 * Answers the board made, or null.
 */
export async function makeShown(
  name: string,
  project: string | null,
  make: () => Promise<TreeChange>,
): Promise<TreeEntry | null> {
  const left = useAppStore.getState().board;
  const projectName = useAppStore.getState().app?.entries.find((entry) => entry.id === project)
    ?.name ?? null;
  const pending: PendingBoard = { id: `pending-${newItemId("b")}`, name, project: projectName };
  NEW_BOARD_INPUT.drop();
  NEW_BOARD_INPUT.start();
  usePendingBoard.setState({ pending });
  // Still the board being made: the person has not gone elsewhere meanwhile.
  const still = () => usePendingBoard.getState().pending?.id === pending.id;
  try {
    const change = await make();
    useAppStore.getState().setEntries(change.entries);
    const created = change.entries.find((entry) => entry.id === change.created);
    if (created === undefined || created.documentId === null) {
      throw new InvalidOperationError({ message: "The core made no board", part: "page" });
    }
    if (still()) {
      // The board opens under its empty canvas, which stays, holding input, until it is ready.
      NEW_BOARD_INPUT.handTo(created.documentId);
      usePendingBoard.setState({
        pending: { ...pending, board: created.documentId, entry: created.id },
      });
      useAppStore.getState().openBoard(created, true);
      // A board that never gets ready never keeps the window: past the bound its input is let go.
      const made = created.documentId;
      clearHoldTimer();
      holdTimer = setTimeout(() => {
        if (usePendingBoard.getState().pending?.board === made) leavePendingBoard();
      }, MAX_HOLD_MS);
    }
    return created;
  } catch (error) {
    // Whatever went wrong, the board left behind comes back and nothing held is played.
    if (still()) {
      NEW_BOARD_INPUT.drop();
      usePendingBoard.setState({ pending: null });
      useAppStore.getState().openBoard(left);
    }
    if (!isExpected(error, MAKE_FAILURES)) throw error;
    sayRefusal(error);
    return null;
  }
}

/**
 * The new board `board` is ready: its empty canvas gives way to it.
 */
export function newBoardReady(board: string): void {
  if (usePendingBoard.getState().pending?.board === board) {
    clearHoldTimer();
    usePendingBoard.setState({ pending: null });
  }
}

/**
 * The board `board` closed before it was ready: its empty canvas goes and nothing held is played,
 * so none of it was (0).
 */
export function newBoardClosed(board: string): number {
  if (usePendingBoard.getState().pending?.board === board) leavePendingBoard();
  return 0;
}

/**
 * Plays the input held for the board made to `board` once it is ready, after its empty canvas
 * has given way to it; answers how many events were played.
 */
export async function playHeldInput(board: string): Promise<number> {
  newBoardReady(board);
  // The board's own screen is drawn before what was held reaches it.
  await DOM_PLAYER.settle();
  return await NEW_BOARD_INPUT.playTo(board, DOM_PLAYER);
}

/**
 * Leaves the board being made, as Home or another board does; it is still made, not opened.
 */
export function leavePendingBoard(): void {
  clearHoldTimer();
  if (usePendingBoard.getState().pending === null) return;
  NEW_BOARD_INPUT.drop();
  usePendingBoard.setState({ pending: null });
}

/**
 * The names the boards of `parent` already have.
 */
function namesIn(parent: string | null): string[] {
  return (useAppStore.getState().app?.entries ?? []).filter((entry) => entry.parent === parent)
    .map((entry) => entry.name);
}

/**
 * Makes a board in `project` from a starting point, fills it with registered commands, and
 * opens it with its name ready to type over in the title bar's switcher (S-BOARD-NEW).
 */
export async function createBoardFrom(
  bridge: Bridge,
  point: StartingPoint,
  project: string | null,
): Promise<void> {
  const parent = await parentForNewBoard(
    useAppStore.getState().app?.entries ?? [],
    project,
    (name) => makeProject(bridge, name),
  );
  const name = freshName(point.boardName, namesIn(parent));
  const created = await makeShown(
    name,
    parent,
    () => bridge.command("vault.board.create", { name, parent }, TREE_CHANGE),
  );
  if (created?.documentId === null || created === null) return;
  const commands = startingCalls(point, () => newItemId("b"), () => newItemId("c"));
  if (commands.length > 0) {
    await bridge.call("board.run", { board: created.documentId, commands, note: null });
  }
}

/**
 * Makes a board in `project` named after template `template`, places a copy of the template on
 * it with `board.blocks.paste`, and opens it with its name ready to type over (#228). A template
 * that cannot be read or placed leaves the board made and empty, and the board says why.
 */
export async function createBoardFromTemplate(
  bridge: Bridge,
  template: Template,
  project: string | null,
): Promise<void> {
  const name = freshName(template.name, namesIn(project));
  const created = await makeShown(
    name,
    project,
    () =>
      bridge.command(
        "vault.board.create",
        project === null ? { name } : { name, parent: project },
        TREE_CHANGE,
      ),
  );
  if (created?.documentId === null || created === null) return;
  const placed = await placeTemplateOn(bridge, created.documentId, template.id);
  if (placed !== null) useBoardStore.getState().notify(placed);
}

/**
 * Where a template's copy is placed: the board's origin.
 */
const ORIGIN = Object.freeze({ x: 0, y: 0 });

/**
 * Places a copy of template `template` on board `board` around the board's origin, as one
 * change; answers null, or why it could not be placed.
 */
async function placeTemplateOn(
  bridge: Bridge,
  board: string,
  template: string,
): Promise<string | null> {
  try {
    const read = await bridge.command(
      "vault.template.read",
      { template },
      TEMPLATE_FRAGMENT_ANSWER,
    );
    const fragment: unknown = JSON.parse(read.fragment);
    const paste = { command: "board.blocks.paste", input: { fragment, at: ORIGIN } };
    const placed = await bridge.call("board.run", { board, commands: [paste], note: null });
    return placed.ok ? null : placed.message;
  } catch (error) {
    return error instanceof Error ? error.message : "That template could not be read";
  }
}

// Going anywhere else while a board is being made (Home, another board, Settings) leaves it: it
// is still made, and not opened over where the person went.
useAppStore.subscribe((state, previous) => {
  const pending = usePendingBoard.getState().pending;
  // The board made opening is not leaving it; any other board, Home or Settings is.
  const opensMade = pending?.board !== undefined && state.board?.documentId === pending.board;
  if ((state.board !== previous.board && !opensMade) || state.settings !== previous.settings) {
    leavePendingBoard();
  }
});
