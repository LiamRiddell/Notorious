/**
 * @module
 * The board's layers as the scene draws them (#135, ADR-0134): each layer's place from the bottom,
 * and which layers are hidden or locked for everyone. A block is on the layer of the outermost
 * block holding it, whatever it names, so a frame's contents stack, hide and lock with the frame;
 * a block naming a layer the board does not have is on Default.
 *
 * Most boards have only Default. Then every block is on the bottom place, nothing is hidden or
 * locked by a layer, and no question walks a block's holders.
 *
 * ```mermaid
 * flowchart LR
 *   LAYERS["setLayers: the board's layers, bottom up"] --> PLACES["Each layer's place, hidden and locked"]
 *   BLOCK["A block"] --> OUTER["Its outermost holder's layer id"]
 *   OUTER --> PLACES
 *   PLACES --> LEVEL["levelOf: where it stacks"]
 *   PLACES --> HIDDEN["hides: concealed with its contents"]
 *   PLACES --> LOCKED["locks: locked as a locked block"]
 * ```
 */
import { DEFAULT_LAYER_ID } from "@notorious/model/blocks";

/**
 * A board layer as the scene reads it: its id and whether it is hidden or locked for everyone.
 * The scene is given them from the bottom up.
 */
export interface SceneLayer {
  readonly id: string;
  readonly hidden: boolean;
  readonly locked: boolean;
}

/**
 * A block as the layers read it: the block holding it and the layer id it names.
 */
export interface LayeredSceneBlock {
  readonly parent: string | null;
  readonly layer?: string | undefined;
}

/**
 * What a new set of layers changed: the layers' places, which are hidden, and which are locked.
 */
export interface LayerChanges {
  readonly order: boolean;
  readonly hidden: boolean;
  readonly locked: boolean;
}

/**
 * Whether two sets hold the same ids.
 */
function sameIds(one: ReadonlySet<string>, other: ReadonlySet<string>): boolean {
  return one.size === other.size && [...one].every((id) => other.has(id));
}

/**
 * Whether two maps give the same place to the same ids.
 */
function samePlaces(
  one: ReadonlyMap<string, number>,
  other: ReadonlyMap<string, number>,
): boolean {
  if (one.size !== other.size) return false;
  for (const [id, place] of one) if (other.get(id) !== place) return false;
  return true;
}

/**
 * The board's layers, and each block's layer read through the blocks holding it.
 */
export class SceneLayers {
  #places: ReadonlyMap<string, number> = new Map();
  #hidden: ReadonlySet<string> = new Set();
  #locked: ReadonlySet<string> = new Set();

  /**
   * Whether the board has a layer besides Default, so a block's layer is worth reading.
   */
  get layered(): boolean {
    return this.#places.size > 1;
  }

  /**
   * Whether some layer is hidden.
   */
  get anyHidden(): boolean {
    return this.#hidden.size > 0;
  }

  /**
   * Whether some layer is locked.
   */
  get anyLocked(): boolean {
    return this.#locked.size > 0;
  }

  /**
   * Takes the board's layers, bottom up, and answers what changed. A layer listed twice keeps its
   * first place; Default is never hidden or locked, whatever it is given.
   */
  set(layers: readonly SceneLayer[]): LayerChanges {
    const places = new Map<string, number>();
    const hidden = new Set<string>();
    const locked = new Set<string>();
    for (const layer of layers) {
      if (places.has(layer.id)) continue;
      places.set(layer.id, places.size);
      if (layer.id === DEFAULT_LAYER_ID) continue;
      if (layer.hidden) hidden.add(layer.id);
      if (layer.locked) locked.add(layer.id);
    }
    const changes = {
      order: !samePlaces(places, this.#places),
      hidden: !sameIds(hidden, this.#hidden),
      locked: !sameIds(locked, this.#locked),
    };
    this.#places = places;
    this.#hidden = hidden;
    this.#locked = locked;
    return changes;
  }

  /**
   * The id of the layer block `id` is on: its outermost holder's, read through `blockOf`, or
   * Default for a layer the board does not have. A block not there, or a loop of holders, stops
   * the walk where it is.
   */
  layerOf(id: string, blockOf: (id: string) => LayeredSceneBlock | undefined): string {
    if (!this.layered) return DEFAULT_LAYER_ID;
    let block = blockOf(id);
    const seen = new Set([id]);
    // Up to the outermost holder the scene has.
    while (block !== undefined && block.parent !== null && !seen.has(block.parent)) {
      const holder = blockOf(block.parent);
      if (holder === undefined) break;
      seen.add(block.parent);
      block = holder;
    }
    const named = block?.layer;
    return named !== undefined && this.#places.has(named) ? named : DEFAULT_LAYER_ID;
  }

  /**
   * The place from the bottom (0) of the layer block `id` is on.
   */
  levelOf(id: string, blockOf: (id: string) => LayeredSceneBlock | undefined): number {
    if (!this.layered) return 0;
    return this.#places.get(this.layerOf(id, blockOf)) ?? 0;
  }

  /**
   * Whether block `id` is on a hidden layer.
   */
  hides(id: string, blockOf: (id: string) => LayeredSceneBlock | undefined): boolean {
    return this.anyHidden && this.#hidden.has(this.layerOf(id, blockOf));
  }

  /**
   * Whether block `id` is on a locked layer.
   */
  locks(id: string, blockOf: (id: string) => LayeredSceneBlock | undefined): boolean {
    return this.anyLocked && this.#locked.has(this.layerOf(id, blockOf));
  }
}
