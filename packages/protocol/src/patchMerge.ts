/**
 * @module
 * Board patches merged into one, each block and connector at its latest state (ADR-0032,
 * docs/architecture/core.md, Fast from the core to the screen). The core merges the patches
 * waiting in a page's queue before the page asks for them, and the page merges what reaches it
 * in one frame; both read the same rules here, so a merge in either place is the same merge.
 *
 * ```mermaid
 * flowchart LR
 *   P1["patch 1: n1 at x 10"] --> MERGE["mergeParts, mergeComments"]
 *   P2["patch 2: n1 at x 20, n2 removed"] --> MERGE
 *   MERGE --> ONE["one patch: n1 at x 20, n2 removed"]
 * ```
 */

/**
 * What a patch carries that merging reads: blocks and connectors by id, the ids taken away, and
 * who took each away. The core's patches, the page's and the story harness's all have it.
 */
export interface MergeablePatch {
  readonly blocks: readonly { readonly id: string }[];
  readonly removed: readonly string[];
  readonly removedBy?: readonly { readonly block: string }[];
  readonly connectors: readonly { readonly id: string }[];
  readonly disconnected: readonly string[];
}

/**
 * Patches merged: each block and connector as the last patch that named it has it, the ones
 * taken away and not brought back since, who took each of those away, and the last patch.
 */
export interface MergedParts<Patch extends MergeablePatch> {
  readonly last: Patch;
  readonly blocks: Patch["blocks"][number][];
  readonly removed: string[];
  readonly removedBy: NonNullable<Patch["removedBy"]>[number][];
  readonly connectors: Patch["connectors"][number][];
  readonly disconnected: string[];
}

/**
 * Patches merged one at a time into their parts: each patch added costs its own size, so a page
 * that waits for ten thousand patches is not charged ten thousand merges of everything before.
 */
export class PartsMerger<Patch extends MergeablePatch> {
  #last: Patch | null = null;
  readonly #blocks = new Map<string, Patch["blocks"][number]>();
  readonly #removed = new Set<string>();
  readonly #removers = new Map<string, NonNullable<Patch["removedBy"]>[number]>();
  readonly #connectors = new Map<string, Patch["connectors"][number]>();
  readonly #disconnected = new Set<string>();

  /**
   * Adds the next patch: a block it names replaces the one before, a block it takes away goes,
   * and one it brings back is no longer taken away; connectors the same.
   */
  add(patch: Patch): void {
    this.#last = patch;
    for (const block of patch.blocks) {
      this.#blocks.set(block.id, block);
      this.#removed.delete(block.id);
    }
    for (const id of patch.removed) {
      this.#blocks.delete(id);
      this.#removed.add(id);
    }
    for (const remover of patch.removedBy ?? []) this.#removers.set(remover.block, remover);
    for (const connector of patch.connectors) {
      this.#connectors.set(connector.id, connector);
      this.#disconnected.delete(connector.id);
    }
    for (const id of patch.disconnected) {
      this.#connectors.delete(id);
      this.#disconnected.add(id);
    }
  }

  /**
   * Whether a block is in the merge, as the last patch that named it left it.
   */
  holds(id: string): boolean {
    return this.#blocks.has(id);
  }

  /**
   * The parts of every patch added, or null before any was. Who took a block away is kept only
   * for the blocks still taken away.
   */
  parts(): MergedParts<Patch> | null {
    const last = this.#last;
    if (last === null) return null;
    const removed = [...this.#removed];
    return {
      last,
      blocks: [...this.#blocks.values()],
      removed,
      removedBy: removed.flatMap((id) => this.#removers.get(id) ?? []),
      connectors: [...this.#connectors.values()],
      disconnected: [...this.#disconnected],
    };
  }
}

/**
 * Patches in the order they came, merged into their parts (`MergedParts`), or null for none.
 */
export function mergeParts<Patch extends MergeablePatch>(
  patches: readonly Patch[],
): MergedParts<Patch> | null {
  const merger = new PartsMerger<Patch>();
  for (const patch of patches) merger.add(patch);
  return merger.parts();
}

/**
 * The comment fields a patch may carry (ADR-0192): the threads it added or changed, whole, the
 * ids of the ones it deleted, and the person's read points when they changed.
 */
export interface CommentPatch<Thread extends { readonly id: string }, Reads> {
  readonly comments?: readonly Thread[];
  readonly commentsRemoved?: readonly string[];
  readonly commentReads?: Reads;
}

/**
 * The comment fields of patches merged: each thread as the last patch that sent it has it, the
 * threads deleted and not sent again since, and the last read points. A field none of them
 * carried is left out.
 */
export interface MergedComments<Thread, Reads> {
  comments?: Thread[];
  commentsRemoved?: string[];
  commentReads?: Reads;
}

/**
 * The comment fields of patches merged one at a time (`MergedComments`), so a thread one patch
 * added is not lost when a later patch in the same merge carried none.
 */
export class CommentsMerger<Thread extends { readonly id: string }, Reads> {
  readonly #threads = new Map<string, Thread>();
  readonly #deleted = new Set<string>();
  #reads: Reads | undefined = undefined;

  /**
   * Adds the next patch's comment fields: a thread it sends replaces the one before, one it
   * deletes goes, and its read points replace the last.
   */
  add(patch: CommentPatch<Thread, Reads>): void {
    for (const thread of patch.comments ?? []) {
      this.#threads.set(thread.id, thread);
      this.#deleted.delete(thread.id);
    }
    for (const id of patch.commentsRemoved ?? []) {
      this.#threads.delete(id);
      this.#deleted.add(id);
    }
    if (patch.commentReads !== undefined) this.#reads = patch.commentReads;
  }

  /**
   * The comment fields of every patch added.
   */
  merged(): MergedComments<Thread, Reads> {
    const merged: MergedComments<Thread, Reads> = {};
    if (this.#threads.size > 0) merged.comments = [...this.#threads.values()];
    if (this.#deleted.size > 0) merged.commentsRemoved = [...this.#deleted];
    if (this.#reads !== undefined) merged.commentReads = this.#reads;
    return merged;
  }
}

/**
 * The comment fields of `patches`, in the order they came, merged (`MergedComments`).
 */
export function mergeComments<Thread extends { readonly id: string }, Reads>(
  patches: readonly CommentPatch<Thread, Reads>[],
): MergedComments<Thread, Reads> {
  const merger = new CommentsMerger<Thread, Reads>();
  for (const patch of patches) merger.add(patch);
  return merger.merged();
}
