/**
 * @module
 * The folds the scene draws (#550, ADR-0139): which blocks are folded, which blocks their folds put
 * away, and how many each folded block hides, for the count it shows. The board stores only each
 * block's `folded`; what that hides is read from the connectors each time with `foldedAway`, so
 * the scene works it out again when a block folds or unfolds, changes frame, or a connector comes,
 * goes or changes ends, and only while some block is folded.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["A block arrives folded or unfolded"] --> NOTE["note: worked out again?"]
 *   LINES["A connector arrives or goes"] --> NOTE
 *   NOTE -->|"yes"| HIDDEN["hidden: foldedAway over the flow graph"]
 *   HIDDEN --> SCENE["The scene conceals them and their connectors"]
 *   HIDDEN --> COUNT["countOf: the number on a folded block"]
 * ```
 */
import { FlowGraph, foldedAway, foldedCount } from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { SceneConnector } from "./sceneConnector.ts";

/**
 * Nothing put away.
 */
const NONE: ReadonlySet<string> = new Set();

/**
 * The folded blocks of a board, and what their folds put away.
 */
export class BlockFolds {
  readonly #folded = new Set<string>();
  #graph: FlowGraph | null = null;
  #parents: ReadonlyMap<string, string | null> = new Map();
  #counts = new Map<string, number>();

  /**
   * Whether any block is folded.
   */
  get folding(): boolean {
    return this.#folded.size > 0;
  }

  /**
   * Whether block `id` is folded.
   */
  has(id: string): boolean {
    return this.#folded.has(id);
  }

  /**
   * The folded blocks.
   */
  folded(): ReadonlySet<string> {
    return this.#folded;
  }

  /**
   * Notes a block that arrived, `before` as it was: true when what is put away must be worked out
   * again, because it folded or unfolded, or changed frame or group while some block is folded.
   */
  note(block: SceneBlock, before: SceneBlock | undefined): boolean {
    const folds = block.folded === true;
    if (folds !== this.#folded.has(block.id)) {
      if (folds) this.#folded.add(block.id);
      else this.#folded.delete(block.id);
      return true;
    }
    return this.folding && (before?.parent ?? null) !== block.parent;
  }

  /**
   * Notes a block removed: true when what is put away must be worked out again, which is when it
   * was folded or some block still is, since the block may have carried a flow.
   */
  drop(id: string): boolean {
    const folded = this.#folded.delete(id);
    return folded || this.folding;
  }

  /**
   * Forgets every fold, for a board loaded again.
   */
  clear(): void {
    this.#folded.clear();
    this.#graph = null;
    this.#parents = new Map();
    this.#counts = new Map();
  }

  /**
   * The blocks the folds put away, read from `connectors` and `blocks` (each block's frame or
   * group, so what a hidden one holds goes with it); nothing when no block is folded. The graph is
   * kept for `countOf` until the next call.
   */
  hidden(
    connectors: Iterable<SceneConnector>,
    blocks: ReadonlyMap<string, SceneBlock>,
  ): ReadonlySet<string> {
    this.#counts = new Map();
    if (!this.folding) {
      this.#graph = null;
      this.#parents = new Map();
      return NONE;
    }
    const parents = new Map<string, string | null>();
    for (const [id, block] of blocks) parents.set(id, block.parent);
    this.#graph = new FlowGraph(connectors);
    this.#parents = parents;
    return foldedAway(this.#graph, this.#folded, parents);
  }

  /**
   * How many blocks folding `id` alone puts away, with what they hold, as of the last `hidden`;
   * 0 for a block that is not folded. Each count is worked out once until the folds change.
   */
  countOf(id: string): number {
    const graph = this.#graph;
    if (graph === null || !this.#folded.has(id)) return 0;
    let count = this.#counts.get(id);
    if (count === undefined) {
      count = foldedCount(graph, id, this.#parents);
      this.#counts.set(id, count);
    }
    return count;
  }
}
