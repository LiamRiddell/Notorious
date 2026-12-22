/**
 * @module
 * A board's layers as the page uses them (#140, ADR-0134), shared by the board controller and the
 * story harness so a story works with layers exactly as the app does. The active layer is the one
 * the person's new blocks go on: theirs alone, kept for the board while it is open and never
 * saved. It falls back to Default when it is removed, hidden or locked, so a new block never lands
 * where it cannot be seen or changed. Moving the selection to a layer and the name a new layer
 * takes are worked out here too; the selection menu's Move to layer and the layers plugin's panel
 * (`@notorious/plugin-layers`, ADR-0377) both read them.
 *
 * ```mermaid
 * flowchart LR
 *   LAYERS["The board's layers, from a load or a patch"] --> KEPT["keptActiveLayer: still usable?"]
 *   KEPT -->|"no"| DEFAULT["Default"]
 *   ADD["board.block.add with no layer"] --> NAMED["withActiveLayer: the active layer's name"]
 *   MOVE["Move to layer, New layer"] --> CALL["board.block.move_to_layer on the selection"]
 * ```
 */
import { DEFAULT_LAYER_ID, type Layer, layerNamed, MAX_LAYERS } from "@notorious/protocol";
import type { CommandCall } from "./edits.ts";

/**
 * The word a new layer's name starts with: "Layer 2", "Layer 3".
 */
export const NEW_LAYER_WORD = "Layer";

/**
 * The board's layers when it has none stored: Default alone.
 */
export const DEFAULT_LAYERS: readonly Layer[] = Object.freeze([
  Object.freeze({ id: DEFAULT_LAYER_ID, name: "Default", z: "", hidden: false, locked: false }),
]);

/**
 * Whether new blocks can go on `layer`: it is shown and unlocked.
 */
function usable(layer: Layer | undefined): layer is Layer {
  return layer !== undefined && !layer.hidden && !layer.locked;
}

/**
 * The active layer kept after the board's layers changed to `layers`: `active` while the board
 * still has it shown and unlocked, otherwise Default.
 */
export function keptActiveLayer(layers: readonly Layer[], active: string): string {
  return usable(layers.find((layer) => layer.id === active)) ? active : DEFAULT_LAYER_ID;
}

/**
 * The name new blocks name to go on the active layer, or null for Default (which a block names by
 * naming none) and for a layer the board no longer has, or cannot take blocks now.
 */
export function activeLayerName(layers: readonly Layer[], active: string): string | null {
  if (active === DEFAULT_LAYER_ID) return null;
  const layer = layers.find((one) => one.id === active);
  return usable(layer) ? layer.name : null;
}

/**
 * The calls with every `board.block.add` that names no layer put on the layer named `name`; the
 * calls as they are for none. A call's input that is not a block specification is left alone,
 * for the board to refuse as it would.
 */
export function withActiveLayer(
  calls: readonly CommandCall[],
  name: string | null,
): readonly CommandCall[] {
  if (name === null) return calls;
  return calls.map((call) => {
    if (call.command !== "board.block.add" || !Object.hasOwn(call.input, "block")) return call;
    const block: unknown = call.input["block"];
    if (typeof block !== "object" || block === null || Object.hasOwn(block, "layer")) return call;
    return { ...call, input: { ...call.input, block: { ...block, layer: name } } };
  });
}

/**
 * The name a new layer takes: "Layer" and the lowest number from 2 that no layer reads as, so
 * the first layer added after Default is "Layer 2". Null when the board holds as many layers as
 * it may.
 */
export function nextLayerName(
  layers: readonly { readonly id: string; readonly name: string }[],
): string | null {
  if (layers.length >= MAX_LAYERS) return null;
  for (let number = 2; number <= MAX_LAYERS + 1; number++) {
    const name = `${NEW_LAYER_WORD} ${number}`;
    if (layerNamed(layers, name) === undefined) return name;
  }
  return null;
}

/**
 * The layer every one of `blocks` is on, by id, or null when they are on different layers or
 * there are none. `layerOf` answers a block's layer as drawn (its outermost holder's).
 */
export function sharedLayer(
  blocks: readonly string[],
  layerOf: (id: string) => string,
): string | null {
  const [first, ...rest] = blocks;
  if (first === undefined) return null;
  const layer = layerOf(first);
  return rest.every((id) => layerOf(id) === layer) ? layer : null;
}

/**
 * The call that puts `blocks`, and everything they hold, on the layer named `name`, adding the
 * layer first when no layer has the name.
 */
export function moveToLayerCall(blocks: readonly string[], name: string): CommandCall {
  return { command: "board.block.move_to_layer", input: { ids: [...blocks], layer: name } };
}
