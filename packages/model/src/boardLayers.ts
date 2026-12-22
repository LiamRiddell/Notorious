/**
 * @module
 * How a board keeps its layers (#135, ADR-0134). The board's layers live in the document's `layers`
 * root map, one entry per layer id holding `{ name, z, hidden, locked }`, so two people adding
 * layers at once both keep theirs, and a rename, a move, a hide or a lock of one layer settles on
 * one value everywhere. The Default layer is there whether or not it is stored: a board that never
 * renamed or moved it holds no entry for it, and a stored entry can rename and move it but never
 * hide or lock it. A block names its layer in its own `layer` key; one naming none, or a layer the
 * board no longer has, is on Default, which keeps a layer removed while someone moved a block onto
 * it from hiding that block on any replica, and an undo of the removal puts every block back.
 *
 * A block held in a frame or a group is on the layer of the outermost block holding it, whatever
 * it names itself, so a frame's contents never stack under the frame or hide apart from it.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["layers root map: id to name, z, hidden, locked"] --> READ["readLayers: Default always, bottom up"]
 *   BLOCK["block map: layer = id"] --> OUTER["the outermost holder's layer"]
 *   OUTER --> KNOWN{"The board has it?"}
 *   READ --> KNOWN
 *   KNOWN -->|"yes"| LAYER["That layer"]
 *   KNOWN -->|"no"| DEFAULT["Default"]
 * ```
 */
import type { LoroMap } from "loro-crdt";
import {
  byLayerOrder,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  LAYER,
  type Layer,
  LAYER_ID,
  MAX_LAYERS,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The name of the document's root map that holds the board's layers.
 */
export const LAYERS_ROOT = "layers";

/**
 * The key of a block's map that names its layer.
 */
export const LAYER_KEY = "layer";

/**
 * One stored layer, read leniently: an entry that is not a name, a key and two flags reads as none,
 * and the Default layer always reads as shown and unlocked.
 */
export function readLayer(id: string, value: unknown): Layer | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const read = check(LAYER, {
    id,
    name: Reflect.get(value, "name"),
    z: Reflect.get(value, "z"),
    hidden: Reflect.get(value, "hidden"),
    locked: Reflect.get(value, "locked"),
  });
  if (!read.ok) return undefined;
  return id === DEFAULT_LAYER_ID ? { ...read.value, hidden: false, locked: false } : read.value;
}

/**
 * Every layer a `layers` root map holds, checked, with Default added when it holds none for it,
 * from the bottom up. Read entry by entry, so an id such as `__proto__` stays an ordinary key. Two
 * people adding layers at once can store more than MAX_LAYERS; every replica keeps the same lowest
 * ones, always with Default among them, and blocks on the rest read as on Default.
 */
export function readLayers(root: LoroMap | null): Layer[] {
  const layers: Layer[] = [];
  let hasDefault = false;
  for (const id of root?.keys() ?? []) {
    const layer = readLayer(id, root?.get(id));
    if (layer === undefined) continue;
    if (layer.id === DEFAULT_LAYER_ID) hasDefault = true;
    layers.push(layer);
  }
  if (!hasDefault) layers.push(DEFAULT_LAYER);
  layers.sort(byLayerOrder);
  if (layers.length <= MAX_LAYERS) return layers;
  const kept = layers.filter((layer) => layer.id !== DEFAULT_LAYER_ID).slice(0, MAX_LAYERS - 1);
  const fallback = layers.find((layer) => layer.id === DEFAULT_LAYER_ID) ?? DEFAULT_LAYER;
  return [...kept, fallback].sort(byLayerOrder);
}

/**
 * The layer id a block's stored value names, or null when it names none or a value that is not an
 * id. Which layer that is the board's question.
 */
export function storedLayerOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const layer: unknown = Reflect.get(value, LAYER_KEY);
  return typeof layer === "string" && check(LAYER_ID, layer).ok ? layer : null;
}

/**
 * Each layer's place from the bottom (0 for the lowest), by id: what stacking compares first.
 */
export function layerRanks(layers: readonly Layer[]): ReadonlyMap<string, number> {
  return new Map(layers.map((layer, rank) => [layer.id, rank]));
}

/**
 * The layer a block is on, from the layer id it names and the board's layers: that layer, or
 * Default for none or for one the board does not have.
 */
export function layerIn(
  layers: ReadonlyMap<string, Layer>,
  named: string | null | undefined,
): Layer {
  const layer = named === null || named === undefined ? undefined : layers.get(named);
  return layer ?? layers.get(DEFAULT_LAYER_ID) ?? DEFAULT_LAYER;
}

/**
 * A block as `layersOfBlocks` reads it: its id, the block holding it, and the layer id it names.
 */
export interface LayeredBlock {
  readonly id: string;
  readonly parent: string | null;
  readonly layer?: string | undefined;
}

/**
 * The layer each of `blocks` is on, by id: its outermost holder's among `blocks`, Default for one
 * naming none or a layer `layers` does not hold. One pass up each chain, each block's answer kept
 * for the blocks it holds; a loop of parents stops where it comes back round.
 */
export function layersOfBlocks(
  blocks: readonly LayeredBlock[],
  layers: readonly Layer[],
): Map<string, Layer> {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const known = new Map(layers.map((layer) => [layer.id, layer]));
  const found = new Map<string, Layer>();
  for (const block of blocks) {
    const chain: string[] = [];
    const seen = new Set<string>();
    let at: LayeredBlock | undefined = block;
    let answer: Layer | undefined;
    // Up to the outermost holder, or to a block already answered.
    while (at !== undefined && !seen.has(at.id)) {
      answer = found.get(at.id);
      if (answer !== undefined) break;
      chain.push(at.id);
      seen.add(at.id);
      const parent: LayeredBlock | undefined = at.parent === null ? undefined : byId.get(at.parent);
      if (parent === undefined) answer = layerIn(known, at.layer);
      at = parent;
    }
    const layer = answer ?? layerIn(known, block.layer);
    for (const id of chain) found.set(id, layer);
  }
  return found;
}
