/**
 * @module
 * The board's layers as one command's checks see them (#135, ADR-0134): the layers and the layer
 * each block names, overlaid with what the earlier edits of the command changed, so a command that
 * unlocks a layer and then moves a block on it passes, and one that locks a layer and then changes
 * a block on it is refused at that edit. Nothing is read for a command on a board with no locked
 * layer that locks none, which is nearly every command.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["Edit of a command"] --> GUARD{"A layer is or may become locked?"}
 *   GUARD -->|"no"| PASS["Not refused"]
 *   GUARD -->|"yes"| RULE["layerLockRefusal: the block's layer and where it goes"]
 *   RULE --> RECORD["Record the edit's layers for the next edit"]
 * ```
 */
import { type Board, layerLockRefusal, type LayerLookup, type LockRefusal } from "@notorious/model";
import {
  type BoardOperation,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  type Layer,
} from "@notorious/protocol";

/**
 * How the pending layers read what the command's earlier edits left: whether a block exists and
 * the block that holds it.
 */
export interface PendingBlocks {
  exists(id: string): boolean;
  parentOf(id: string): string | null;
}

/**
 * The most levels of holders walked up from a block: past any frame and group nesting a board
 * allows, and a loop of parents stops sooner.
 */
const MAX_HOLDERS = 256;

/**
 * The layers of a board while one command is checked.
 */
export class PendingLayers {
  /**
   * Each layer an earlier edit set, or null for one it removed.
   */
  readonly #layers = new Map<string, Layer | null>();
  /**
   * The layer id each block an earlier edit added or moved names, or null for none.
   */
  readonly #named = new Map<string, string | null>();
  /**
   * Whether any layer is locked, or the command sets one: when not, no edit is refused.
   */
  readonly #guarded: boolean;
  readonly #lookup: LayerLookup = {
    layerOf: (id) => this.layerOf(id),
    layer: (id) => this.layer(id),
  };

  constructor(
    private readonly board: Board,
    private readonly blocks: PendingBlocks,
    operations: readonly BoardOperation[],
  ) {
    this.#guarded = operations.some((operation) => operation.action === "layer") ||
      board.layers().some((layer) => layer.locked);
  }

  /**
   * Why edit `at` is refused by a locked layer, as the earlier edits left the layers, or null.
   */
  refusal(operation: BoardOperation, at: number): LockRefusal | null {
    return this.#guarded ? layerLockRefusal(operation, at, this.#lookup) : null;
  }

  /**
   * Records the layers an edit leaves, for the edits after it.
   */
  record(operation: BoardOperation): void {
    if (!this.#guarded) return;
    if (operation.action === "add") {
      this.#named.set(operation.block.id, operation.block.layer ?? null);
    }
    if (operation.action === "blockLayer") this.#named.set(operation.id, operation.layer);
    if (operation.action === "layer") this.#layers.set(operation.layer.id, operation.layer);
    if (operation.action === "layerRemove") this.#layers.set(operation.id, null);
  }

  /**
   * The layer with id `id` (Default for null), as the earlier edits left it, or undefined for none.
   */
  layer(id: string | null): Layer | undefined {
    const key = id ?? DEFAULT_LAYER_ID;
    if (!this.#layers.has(key)) return this.board.layer(key);
    const set = this.#layers.get(key);
    if (set !== null && set !== undefined) return set;
    return key === DEFAULT_LAYER_ID ? DEFAULT_LAYER : undefined;
  }

  /**
   * The layer a block is on as the earlier edits left it: its outermost holder's, Default for a
   * layer that is not there, undefined for no such block.
   */
  layerOf(id: string): Layer | undefined {
    if (!this.blocks.exists(id)) return undefined;
    const outer = this.#outermostOf(id);
    const named = this.#named.has(outer)
      ? this.#named.get(outer) ?? null
      : this.board.storedLayerOf(outer) ?? null;
    return this.layer(named) ?? this.layer(null);
  }

  /**
   * The outermost block holding `id`, as the earlier edits left the parents.
   */
  #outermostOf(id: string): string {
    const seen = new Set([id]);
    let at = id;
    for (let depth = 0; depth < MAX_HOLDERS; depth++) {
      const parent = this.blocks.parentOf(at);
      if (parent === null || seen.has(parent)) break;
      seen.add(parent);
      at = parent;
    }
    return at;
  }
}
