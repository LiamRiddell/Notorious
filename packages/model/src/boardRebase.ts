/**
 * @module
 * A device's edits of a board rebased onto the vault's state (ADR-0449 section 4, #2449). The
 * edits are what the device's copy changed since its base: the base is a version both the device
 * and the vault held, the head is the copy with the edits. They are read as a Loro diff of the head
 * over the base and applied, as new changes under a fresh peer of the device's replica, to the
 * vault's state. Map and list edits follow everything the vault now holds, as a person's later edits
 * would; text whose container the vault removed or whose text the vault changed since the base is
 * never merged silently: its edit is not applied and the device's own text is placed as a conflict
 * copy, a new note block beside the original, for the person to place (#2450).
 *
 * ```mermaid
 * flowchart LR
 *   HEAD["The device's copy with its edits"] --> DIFF["diff over the base"]
 *   BASE["The base version"] --> DIFF
 *   VAULT["The vault's state, a fresh peer"] --> APPLY["the diff applied as new changes"]
 *   DIFF --> TEXT{"a text the vault changed?"}
 *   TEXT -->|"no"| APPLY
 *   TEXT -->|"yes"| COPY["a conflict copy, the edit left out"]
 * ```
 *
 * Nothing is written by this module: it answers the rebased document, and the caller saves it. A
 * base that cannot be read, or a diff the vault's state refuses, answers null so the caller keeps
 * the edits where they are.
 */
import { isNotoriousError } from "@notorious/validation/errors";
import { type ContainerID, type Diff, LoroText } from "loro-crdt";
import { Board } from "./board.ts";
import { CrdtDocument, loroOf } from "./crdt.ts";

/**
 * The CRDT's own handle on a document, which this module only reads from.
 */
type Handle = ReturnType<typeof loroOf>;

/**
 * A text the vault changed since the base, for the person to place.
 */
export interface BoardConflict {
  /**
   * The keys from a root of the board to the text, such as `blocks`, a block's id, `text`.
   */
  readonly path: readonly string[];
  /**
   * The device's own text, with its edits.
   */
  readonly text: string;
}

/**
 * What a rebase made.
 */
export interface BoardRebased {
  readonly document: CrdtDocument;
  /**
   * How many changed containers were applied.
   */
  readonly applied: number;
  /**
   * The ids of the note blocks placed as conflict copies, one per text the vault changed.
   */
  readonly copies: readonly string[];
  /**
   * The conflicts that could not be placed as a copy, which keep the edits held.
   */
  readonly conflicts: readonly BoardConflict[];
}

/**
 * The most containers one rebase reads, so a hostile or runaway history never holds the thread.
 */
export const MAX_REBASED_CONTAINERS = 100_000;

/**
 * The text at `path` in `loro`, or undefined when there is none there.
 */
function textAt(loro: Handle, path: readonly string[]): string | undefined {
  // A key with a slash cannot be named by a path string, so it is read as no text there.
  if (path.length === 0 || path.some((key) => typeof key !== "string" || key.includes("/"))) {
    return undefined;
  }
  const found = loro.getByPath(path.join("/"));
  return found instanceof LoroText ? found.toString() : undefined;
}

/**
 * The keys from a root to the container `id` in `loro`, or null when it has no path (removed).
 */
function pathOf(loro: Handle, id: ContainerID): readonly string[] | null {
  const path = loro.getPathToContainer(id);
  if (path === undefined) return null;
  return path.map((key) => String(key));
}

/**
 * Splits the diff: the entries to apply, and the conflicts for texts the vault changed.
 */
function sorted(
  entries: [ContainerID, Diff][],
  head: Handle,
  atBase: Handle,
  vault: Handle,
): { keep: [ContainerID, Diff][]; conflicts: BoardConflict[] } {
  const keep: [ContainerID, Diff][] = [];
  const conflicts: BoardConflict[] = [];
  for (const entry of entries) {
    const [id, change] = entry;
    if (change.type !== "text") {
      keep.push(entry);
      continue;
    }
    const path = pathOf(head, id);
    const original = path === null ? undefined : textAt(atBase, path);
    // A text the base never held is a new block's, which comes across whole with its block.
    if (path === null || original === undefined) {
      keep.push(entry);
      continue;
    }
    if (textAt(vault, path) === original) {
      keep.push(entry);
      continue;
    }
    conflicts.push({ path, text: textAt(head, path) ?? "" });
  }
  return { keep, conflicts };
}

/**
 * An id for the conflict copy of block `id` that no block of `board` has.
 */
function copyId(board: Board, id: string): string {
  for (let number = 1;; number += 1) {
    const candidate = `${id.slice(0, 50)}-copy${number}`;
    if (board.block(candidate) === undefined) return candidate;
  }
}

/**
 * Places each conflict as a note block holding the device's own text, beside the block it was
 * written in: where the vault's state still has the block, or where the device's copy had it.
 * Answers the new ids, and the conflicts it could not place (a text that is not a block's).
 */
function placeCopies(
  rebased: CrdtDocument,
  head: CrdtDocument,
  conflicts: readonly BoardConflict[],
): { copies: string[]; unplaced: BoardConflict[] } {
  const board = Board.open(rebased);
  const mine = Board.open(head);
  const copies: string[] = [];
  const unplaced: BoardConflict[] = [];
  for (const conflict of conflicts) {
    const [root, id, field] = conflict.path;
    const original = id === undefined ? undefined : board.block(id) ?? mine.block(id);
    if (root !== "blocks" || field !== "text" || id === undefined || original === undefined) {
      unplaced.push(conflict);
      continue;
    }
    // The note takes the original's size and sits to its right, holding only the device's own text.
    const copy = copyId(board, id);
    board.addBlock({
      id: copy,
      kind: "note",
      x: original.x + original.w + COPY_GAP,
      y: original.y,
      w: original.w,
      h: original.h,
      text: conflict.text,
    });
    copies.push(copy);
  }
  if (copies.length > 0) rebased.commit("board.rebase.conflict");
  return { copies, unplaced };
}

/**
 * The space between a block and its conflict copy, in board units.
 */
const COPY_GAP = 40;

/**
 * Rebases the edits `head` holds past `base` onto `vault`, the vault's current state, as new
 * changes under a fresh peer of `writer`'s replica. Answers null when the base cannot be read in
 * `head` or the vault's state refuses the diff.
 */
export function rebaseBoardEdits(
  head: CrdtDocument,
  base: Uint8Array,
  vault: Uint8Array,
  writer: string,
): BoardRebased | null {
  // An empty base reads as "everything is mine", which would put the whole board in twice.
  const atBase = base.byteLength === 0 ? null : head.at(base);
  if (atBase === null || loroOf(atBase).oplogFrontiers().length === 0) return null;
  const loroHead = loroOf(head);
  const rebased = CrdtDocument.create(writer);
  try {
    rebased.import(vault);
    const entries = loroHead.diff(
      loroOf(atBase).oplogFrontiers(),
      loroHead.oplogFrontiers(),
      false,
    );
    if (entries.length > MAX_REBASED_CONTAINERS) return null;
    const { keep, conflicts } = sorted(entries, loroHead, loroOf(atBase), loroOf(rebased));
    if (keep.length > 0) {
      loroOf(rebased).applyDiff(keep);
      rebased.commit("board.rebase");
    }
    const placed = placeCopies(rebased, head, conflicts);
    return {
      document: rebased,
      applied: keep.length,
      copies: placed.copies,
      conflicts: placed.unplaced,
    };
  } catch (error) {
    rebased.free();
    // A fault of ours goes on; the vault's state refusing the diff, for instance an edit to a block
    // it removed, saved nothing from this copy, so the edits stay where they are for another try.
    if (isNotoriousError(error)) throw error;
    return null;
  }
}
