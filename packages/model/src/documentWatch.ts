/**
 * @module
 * How a board knows what it kept is still true of its document (#1520, ADR-0348). The board keeps
 * what it read of each card (`BlockHandles`) and of the fold records between commands, which is
 * true only while nothing but the board wrote the document. A watch notes the document as the
 * board leaves it, its operation count and its version, and says later what changed: nothing (the
 * count is the same, since operations are only ever added), which blocks and whether the folds
 * (an import of another device's changes, read from the operations the CRDT holds since the noted
 * version), or that it cannot tell (a revert, edits not yet committed, a change too large to read
 * operation by operation), when the board reads everything again.
 *
 * The operations are read as the CRDT's JSON update, not as its diff: the first diff on a
 * document just opened rebuilds the state at the old version, 70 to 150 ms for 10,000 blocks,
 * while the update since a version is read in a millisecond at any size of history.
 *
 * ```mermaid
 * flowchart LR
 *   NOTE["note(): count and version"] --> ASK["changes()"]
 *   ASK -->|"same count"| NONE["none: keep every handle"]
 *   ASK -->|"a few operations more"| DIFF["blocks and folds the diff names"]
 *   ASK -->|"revert, pending edits, many operations"| UNKNOWN["unknown: read everything again"]
 *   DIFF --> SOME["forget those handles only"]
 * ```
 */
import type { ContainerID, LoroDoc, VersionVector } from "loro-crdt";
import { blockOfBoxKey, BOXES_ROOT } from "./blockBoxes.ts";

/**
 * The most operations an import may hold and still be read operation by operation; past it the
 * board reads everything again, which is cheaper for a large change (the spatial index has the
 * same bound, `REBUILD_OPERATIONS`).
 */
export const MAX_WATCHED_OPERATIONS = 2_000;

/**
 * What changed in a document since it was noted: `none`, `unknown`, or the blocks and whether the
 * fold records the changes touched.
 */
export type WatchedChanges =
  | "none"
  | "unknown"
  | { readonly blocks: ReadonlySet<string>; readonly folds: boolean };

/**
 * The name of the document's root map of blocks, and of its fold records.
 */
const BLOCKS_ROOT = "blocks";
const FOLDS_ROOT_NAME = "folds";

/**
 * A root container's id, as the CRDT writes it: `cid:root-<name>:<type>`. A name holds no colon.
 */
const ROOT_CONTAINER = /^cid:root-([^:]*):[A-Za-z]+$/;

/**
 * Notes a board's document and reports what changed in it since.
 */
export class DocumentWatch {
  readonly #document: LoroDoc;
  /**
   * How many operations the document held when it was noted; null before the first note and after
   * `forget`.
   */
  #operations: number | null = null;
  /**
   * The document's version when it was noted, or null when edits were pending then (a version does
   * not hold them) and no later look at an unchanged document has filled it in.
   */
  #version: VersionVector | null = null;

  constructor(document: LoroDoc) {
    this.#document = document;
  }

  /**
   * Notes the document as it is now: what the board kept is true of it.
   */
  note(): void {
    this.#operations = this.#document.opCount();
    this.#version = this.#document.getPendingTxnLength() === 0
      ? this.#document.oplogVersion()
      : null;
  }

  /**
   * Forgets what was noted, so the next question says it cannot tell.
   */
  forget(): void {
    this.#operations = null;
    this.#version = null;
  }

  /**
   * Looks up where `container` sits, which the first lookup on a document just opened takes about
   * 13 ms for 10,000 blocks to prepare (and later ones nothing). Meant for idle time, so the first
   * import to be placed in a block does not wait for it.
   */
  prepare(container: ContainerID): void {
    this.#document.getPathToContainer(container);
  }

  /**
   * Whether the document holds the operations it did when it was noted.
   */
  matches(): boolean {
    return this.#operations === this.#document.opCount();
  }

  /**
   * What changed in the document since it was noted. Nothing is changed in the document, and
   * edits pending in it are never committed by the question.
   */
  changes(): WatchedChanges {
    const now = this.#document.opCount();
    const pending = this.#document.getPendingTxnLength();
    if (this.#operations === now) {
      // Pending edits were noted with the count, and are committed now: the version is known.
      if (this.#version === null && pending === 0) this.#version = this.#document.oplogVersion();
      return "none";
    }
    const from = this.#version;
    // Reading the operations commits the edits pending in a document, which would split a command
    // in two.
    if (this.#operations === null || from === null || pending > 0) return "unknown";
    const grown = now - this.#operations;
    if (grown < 0 || grown > MAX_WATCHED_OPERATIONS) return "unknown";
    return this.#changedSince(from);
  }

  /**
   * The blocks and folds the operations since `from` name, or `unknown` for one that cannot be
   * placed in a block: the container of a block taken away in the same import, or an operation
   * of a shape this build does not read.
   */
  #changedSince(from: VersionVector): WatchedChanges {
    const update = this.#document.exportJsonUpdates(from, undefined, false);
    const blocks = new Set<string>();
    let folds = false;
    for (const change of update.changes) {
      for (const operation of change.ops) {
        const root = rootOf(operation.container);
        if (root === FOLDS_ROOT_NAME) {
          folds = true;
        } else if (root === BLOCKS_ROOT || root === BOXES_ROOT) {
          // The root map of blocks names those added, replaced or taken away by its key, and
          // `boxes` names the block a box is about by the key it is kept under.
          const key = "key" in operation.content ? operation.content.key : undefined;
          const block = typeof key !== "string"
            ? null
            : root === BOXES_ROOT
            ? blockOfBoxKey(key)
            : key;
          if (block === null) return "unknown";
          blocks.add(block);
        } else if (root === undefined) {
          // A container made by an operation: a block's own map, or a text or list inside it.
          const id = this.#blockOf(operation.container);
          if (id === undefined) return "unknown";
          if (id !== null) blocks.add(id);
        }
      }
    }
    return { blocks, folds };
  }

  /**
   * The id of the block the container `container` sits in, null for one that sits elsewhere (a
   * connector, a comment), and undefined for one the document cannot place.
   */
  #blockOf(container: ContainerID): string | null | undefined {
    const path = this.#document.getPathToContainer(container);
    if (path === undefined) return undefined;
    if (path[0] !== BLOCKS_ROOT) return null;
    const id = path[1];
    return typeof id === "string" ? id : undefined;
  }
}

/**
 * The name of the root container `container` is, or undefined for one that is not a root.
 */
function rootOf(container: ContainerID): string | undefined {
  const match = ROOT_CONTAINER.exec(container);
  return match?.[1];
}
