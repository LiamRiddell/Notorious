/**
 * @module
 * The core's board patches merged into one (ADR-0032, docs/architecture/core.md, Fast from the
 * core to the screen): a page's queue keeps each block and connector at its latest state, so a
 * block moved a hundred times before the page asks is sent once, where it ended. The rules are
 * the page's own (`PartsMerger`, `CommentsMerger` in `@notorious/protocol`), with the board's
 * fields that come whole (start view, background, tags, layers) taken from the last patch that
 * carried each. Patches are added one at a time, each costing only its own size.
 */
import {
  type CommentReadPoints,
  CommentsMerger,
  type CommentThread,
  PartsMerger,
} from "@notorious/protocol";
import type { BoardPatch } from "./boardView.ts";

/**
 * Patches merged one at a time into one patch, starting from the first.
 */
export class BoardPatchMerger {
  readonly #parts = new PartsMerger<BoardPatch>();
  readonly #comments = new CommentsMerger<CommentThread, CommentReadPoints>();
  readonly #others = new Set<string>();
  readonly #agents = new Set<string>();
  #startView: BoardPatch["startView"] = undefined;
  #background: BoardPatch["background"] = undefined;
  #tags: BoardPatch["tags"] = undefined;
  #layers: BoardPatch["layers"] = undefined;
  /**
   * The last patch added, and whether it is the only one, which is answered as it is.
   */
  #last: BoardPatch;
  #single = true;

  constructor(first: BoardPatch) {
    this.#last = first;
    this.#take(first);
  }

  /**
   * Adds the next patch.
   */
  add(patch: BoardPatch): void {
    this.#single = false;
    this.#last = patch;
    this.#take(patch);
  }

  #take(patch: BoardPatch): void {
    this.#parts.add(patch);
    this.#comments.add(patch);
    for (const id of patch.changedByOthers ?? []) this.#others.add(id);
    for (const id of patch.changedByAgents ?? []) this.#agents.add(id);
    if (patch.startView !== undefined) this.#startView = patch.startView;
    if (patch.background !== undefined) this.#background = patch.background;
    if (patch.tags !== undefined) this.#tags = patch.tags;
    if (patch.layers !== undefined) this.#layers = patch.layers;
  }

  /**
   * The patches added as one: each block and connector as the last patch named it, the ones
   * taken away and not brought back, who took each away, the blocks someone else changed that
   * are still on the board, the comment threads and read points, the board's fields that come
   * whole, and the last patch's board and number. The first alone is answered as it is.
   */
  patch(): BoardPatch {
    const parts = this.#parts.parts();
    if (this.#single || parts === null) return this.#last;
    // Someone else's change to a block taken away after it is not shown on a card that is gone.
    const others = [...this.#others].filter((id) => this.#parts.holds(id));
    const agents = [...this.#agents].filter((id) => this.#parts.holds(id));
    const startView = this.#startView;
    const background = this.#background;
    const tags = this.#tags;
    const layers = this.#layers;
    return {
      board: parts.last.board,
      seq: parts.last.seq,
      blocks: parts.blocks,
      removed: parts.removed,
      removedBy: parts.removedBy,
      ...(others.length > 0 ? { changedByOthers: others } : {}),
      ...(agents.length > 0 ? { changedByAgents: agents } : {}),
      connectors: parts.connectors,
      disconnected: parts.disconnected,
      ...(startView === undefined ? {} : { startView }),
      ...(background === undefined ? {} : { background }),
      ...(tags === undefined ? {} : { tags }),
      ...(layers === undefined ? {} : { layers }),
      ...this.#comments.merged(),
    };
  }
}

/**
 * `patches`, in the order they came, as one (`BoardPatchMerger`); one is answered as it is, and
 * none is null.
 */
export function mergeBoardPatches(patches: readonly BoardPatch[]): BoardPatch | null {
  const [first, ...rest] = patches;
  if (first === undefined) return null;
  const merger = new BoardPatchMerger(first);
  for (const patch of rest) merger.add(patch);
  return merger.patch();
}
