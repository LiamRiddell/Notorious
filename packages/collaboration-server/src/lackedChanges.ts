/**
 * @module
 * What the vault worker holds of an open board and the board lacks (#4342): what a crash left in the
 * board's journal, when another program held the file as the board opened, or when the vault worker
 * that opened it could not read it and the one that took its place could. The board takes it in as a
 * change of its own (`BoardActor.takeIn`), which every client hears and the vault keeps, so nobody is
 * let go of, no edit under way is refused and what was typed can still be undone, but for typing in a
 * note it changed.
 *
 * ```mermaid
 * flowchart LR
 *   VAULT["Vault worker: read late"] -->|"lacked"| WAIT{"Is a person typing in<br/>a block it changes?"}
 *   WAIT -->|"yes: looked at again each second"| WAIT
 *   WAIT -->|"no"| BOARD["Imported: one change of the board's own"]
 *   BOARD --> CLIENTS["Every client: a patch"]
 * ```
 */
import {
  Board,
  boardChangesSince,
  boardVersion,
  CrdtDocument,
  CrdtError,
  freeInTurn,
} from "@notorious/model";
import { logError } from "@notorious/validation/errorReports";
import type { ChangeCounts, LockDetails } from "@notorious/protocol";
import { countItem, noCounts } from "./changeCounts.ts";

/**
 * What a change of the board's own touched, for the clients that draw it and the undos it may stand
 * in the way of.
 */
export interface Touched {
  readonly blocks: readonly string[];
  readonly connectors: readonly string[];
  readonly comments: boolean;
  /**
   * What of it was added, changed and removed, as History and the activity log say it (#4262).
   */
  readonly counts: ChangeCounts;
}

/**
 * What the vault worker handed over and a board has not taken in yet.
 */
export interface Lacked {
  readonly update: Uint8Array;
  /**
   * Told once the board has it.
   */
  readonly taken: () => void;
  /**
   * The blocks it changes, or null until they were worked out.
   */
  blocks: readonly string[] | null;
}

/**
 * A change that touched nothing a client draws by its id, as a plugin's migration.
 */
export const NOTHING_TOUCHED: Touched = Object.freeze({
  blocks: [],
  connectors: [],
  comments: false,
  counts: noCounts(),
});

/**
 * Whether `board` has nothing to take in from `update`: it holds all of it already, or the bytes
 * can't be read, which is logged. Only the header is read, so a whole board's state is cheap to ask
 * about.
 */
export function hasAll(board: Board, update: Uint8Array): boolean {
  try {
    return board.document.includes(update);
  } catch (error) {
    if (!(error instanceof CrdtError)) throw error;
    logError(error);
    return true;
  }
}

/**
 * Takes `update` into `board` and answers what it touched, or null when the board holds all of it
 * already. An update that can't be read is logged and changes nothing: the vault worker holds it.
 */
export function takeInUpdate(board: Board, update: Uint8Array): Touched | null {
  if (hasAll(board, update)) return null;
  try {
    return imported(board, update);
  } catch (error) {
    if (!(error instanceof CrdtError)) throw error;
    logError(error);
    return null;
  }
}

/**
 * Imports `update` into `board` and answers what that touched. When too much changed to tell,
 * everything there was and everything there is counts as touched.
 */
function imported(board: Board, update: Uint8Array): Touched {
  const { document } = board;
  const before = boardVersion(document);
  // What was there before is read first: an item is counted by whether it was there and whether it is.
  const there = { blocks: new Set(board.blockIds()), connectors: new Set(board.connectorIds()) };
  const folds = board.foldedCards();
  document.import(update);
  const changes = boardChangesSince(document, before);
  const touched = changes === null
    ? {
      blocks: new Set([...there.blocks, ...board.blockIds()]),
      connectors: new Set([...there.connectors, ...board.connectorIds()]),
      comments: true,
    }
    : {
      blocks: new Set([...changes.blocks, ...cardsFoldedSince(board, folds)]),
      connectors: new Set(changes.connectors),
      comments: changes.roots.has("comments"),
    };
  // The counts History and the activity log show, asked the same way as those of an edit (#4262).
  const counts = noCounts();
  for (const id of touched.blocks) {
    countItem(counts.blocks, there.blocks.has(id), board.hasBlock(id));
  }
  for (const id of touched.connectors) {
    countItem(counts.connectors, there.connectors.has(id), board.hasConnector(id));
  }
  const { comments } = touched;
  return { blocks: [...touched.blocks], connectors: [...touched.connectors], comments, counts };
}

/**
 * The cards on `board` that a fold record not among `before` names: a fold is kept beside the cards
 * and not in them, so a card folded or opened is no block that changed.
 */
function cardsFoldedSince(
  board: Board,
  before: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const written = [...board.foldedCards()].filter(([key]) => !before.has(key));
  return written.flatMap(([, cards]) => [...cards]).filter((card) => board.hasBlock(card));
}

/**
 * The blocks `update` would touch on `board`, worked out on a copy.
 */
export function blocksTouchedBy(board: Board, update: Uint8Array): readonly string[] {
  const copy = CrdtDocument.create();
  copy.import(board.document.exportSnapshot());
  try {
    return takeInUpdate(Board.open(copy), update)?.blocks ?? [];
  } finally {
    freeInTurn(copy);
  }
}

/**
 * Whether a lock says that a person is typing in its block.
 */
export function isTyping(lock: LockDetails): boolean {
  return lock.kind === "editing" && lock.holder.kind === "person";
}
