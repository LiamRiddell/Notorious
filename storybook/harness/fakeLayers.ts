/**
 * @module
 * Layers on the fake board (#135, #140, ADR-0134), as the core plans them: `board.layer.add` puts
 * a layer at the top, `.rename`, `.set_hidden`, `.set_locked`, `.arrange` and `.remove` change one
 * named by its name, `board.block.move_to_layer` puts blocks and everything they hold on a layer
 * (adding it first when no layer has the name), and a new block may name its layer. Default is
 * never hidden, locked or removed, a name is taken once, and nothing goes on a locked layer.
 *
 * The boundary: the fake board keeps no undo step for a layer's own edits (the core does, tested
 * in the collaboration server), and re-keys every layer on an arrange rather than finding one key
 * between neighbors; the order it reaches is the same.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["board.layer.* or move_to_layer"] --> NAME{"A layer has the name?"}
 *   NAME -->|"no, moving blocks"| ADD["Added at the top"]
 *   NAME -->|"no, anything else"| REFUSE["Refused"]
 *   NAME -->|"yes"| EDIT["The layers list changed in the draft"]
 *   ADD --> EDIT
 *   EDIT --> PATCH["The patch carries the layers"]
 * ```
 */
import type { SceneBlock } from "@notorious/canvas";
import { DEFAULT_LAYER_ID, keyBetween, keysBetween, type Layer } from "@notorious/model/blocks";
import { layerNamed, MAX_LAYERS } from "@notorious/protocol";

/**
 * The board's layers as a run changes them: the list from the bottom up, and whether it changed.
 */
export interface DraftLayers {
  list: readonly Layer[];
  changed: boolean;
}

/**
 * What a layer command reads and changes of a draft.
 */
export interface LayerDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
  readonly layers?: DraftLayers;
}

/**
 * The layer named `name`, or the reason there is none.
 */
function named(layers: DraftLayers, name: unknown): Layer | string {
  if (typeof name !== "string") return "not a layer name";
  return layerNamed(layers.list, name) ?? `no layer is named ${name}`;
}

/**
 * Puts `layer` in place of the layer with its id, kept in order by key.
 */
function replaced(layers: DraftLayers, layer: Layer): void {
  layers.list = layers.list.map((one) => one.id === layer.id ? layer : one);
  layers.changed = true;
}

/**
 * Adds a layer named `name` at the top, shown and unlocked: the new layer, or why not.
 */
function addLayer(layers: DraftLayers, name: unknown): Layer | string {
  if (typeof name !== "string" || name.trim() === "") return "not a layer name";
  const taken = layerNamed(layers.list, name);
  if (taken !== undefined) return `a layer named ${taken.name} exists`;
  if (layers.list.length >= MAX_LAYERS) {
    return `a board holds at most ${MAX_LAYERS} layers`;
  }
  const ids = new Set(layers.list.map((layer) => layer.id));
  let number = layers.list.length;
  while (ids.has(`layer-${number}`)) number++;
  const top = layers.list.at(-1)?.z ?? "";
  const z = keyBetween(top === "" ? null : top, null);
  if (z === null) return "no room above the top layer";
  const layer = {
    id: `layer-${number}`,
    name,
    z,
    hidden: false,
    locked: false,
  };
  layers.list = [...layers.list, layer];
  layers.changed = true;
  return layer;
}

/**
 * Moves the layer named `name` to `place` from the bottom, or `to` the front, the back, or a step
 * forward or backward, keying every layer again in the new order.
 */
function arrangeLayer(
  layers: DraftLayers,
  name: unknown,
  to: unknown,
  place: unknown,
) {
  const layer = named(layers, name);
  if (typeof layer === "string") return layer;
  const from = layers.list.findIndex((one) => one.id === layer.id);
  const last = layers.list.length - 1;
  const steps: Readonly<Record<string, number>> = {
    front: last,
    back: 0,
    forward: Math.min(last, from + 1),
    backward: Math.max(0, from - 1),
  };
  const target = typeof to === "string" && Object.hasOwn(steps, to)
    ? steps[to]
    : typeof place === "number" && Number.isFinite(place)
    ? Math.min(last, Math.max(0, Math.trunc(place)))
    : undefined;
  if (target === undefined) return "give to or place";
  if (target === from) return undefined;
  const rest = layers.list.filter((one) => one.id !== layer.id);
  const order = [...rest.slice(0, target), layer, ...rest.slice(target)];
  const keys = keysBetween(null, null, order.length) ?? [];
  layers.list = order.map((one, at) => ({ ...one, z: keys[at] ?? one.z }));
  layers.changed = true;
  return undefined;
}

/**
 * Changes one flag of the layer named `name`; Default refuses being hidden or locked.
 */
function flagLayer(
  layers: DraftLayers,
  name: unknown,
  flag: "hidden" | "locked",
  value: unknown,
): string | undefined {
  const layer = named(layers, name);
  if (typeof layer === "string") return layer;
  if (typeof value !== "boolean") return `not ${flag} or not`;
  if (layer[flag] === value) return undefined;
  if (layer.id === DEFAULT_LAYER_ID) {
    return `the Default layer is never ${flag}`;
  }
  replaced(layers, { ...layer, [flag]: value });
  return undefined;
}

/**
 * The blocks of `ids` and everything they hold, at any depth, once each.
 */
function withContents(
  blocks: ReadonlyMap<string, SceneBlock>,
  ids: readonly string[],
): string[] {
  const seen = new Set<string>();
  const pending = [...ids];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    for (const block of blocks.values()) {
      if (block.parent === next) pending.push(block.id);
    }
  }
  return [...seen];
}

/**
 * Puts blocks `ids` and their contents on the layer named `name`, adding it when none has it.
 */
function moveToLayer(
  draft: LayerDraft,
  layers: DraftLayers,
  ids: unknown,
  name: unknown,
) {
  if (
    !Array.isArray(ids) ||
    !ids.every((id) => typeof id === "string" && draft.blocks.has(id))
  ) {
    return "not blocks on the board";
  }
  const known = typeof name === "string" ? layerNamed(layers.list, name) : undefined;
  const layer = known ?? addLayer(layers, name);
  if (typeof layer === "string") return layer;
  if (layer.locked) return `the layer ${layer.name} is locked`;
  for (const id of withContents(draft.blocks, ids.map(String))) {
    const block = draft.blocks.get(id);
    if (block === undefined) continue;
    const { layer: _old, ...rest } = block;
    draft.blocks.set(
      id,
      layer.id === DEFAULT_LAYER_ID ? rest : { ...rest, layer: layer.id },
    );
    draft.changedBlocks.add(id);
  }
  return undefined;
}

/**
 * The layer id a new block naming the layer `name` stores (none for Default), or why it cannot go
 * there: no layer has the name, or the layer is locked.
 */
export function newBlockLayer(
  layers: DraftLayers | undefined,
  name: unknown,
): { readonly layer?: string } | string {
  if (name === undefined) return {};
  const layer = named(layers ?? { list: [], changed: false }, name);
  if (typeof layer === "string") return layer;
  if (layer.locked) return `the layer ${layer.name} is locked`;
  return layer.id === DEFAULT_LAYER_ID ? {} : { layer: layer.id };
}

/**
 * Renames the layer named `name` to `to`, refusing an empty name or one another layer reads as.
 */
function renameLayer(
  layers: DraftLayers,
  name: unknown,
  to: unknown,
): string | undefined {
  const layer = named(layers, name);
  if (typeof layer === "string") return layer;
  if (typeof to !== "string" || to.trim() === "") return "not a layer name";
  const taken = layerNamed(layers.list, to, layer.id);
  if (taken !== undefined) return `a layer named ${taken.name} exists`;
  if (layer.name !== to) replaced(layers, { ...layer, name: to });
  return undefined;
}

/**
 * Removes the layer named `name`; Default is never removed. Its blocks read as on Default.
 */
function removeLayer(layers: DraftLayers, name: unknown): string | undefined {
  const layer = named(layers, name);
  if (typeof layer === "string") return layer;
  if (layer.id === DEFAULT_LAYER_ID) {
    return "the Default layer cannot be removed";
  }
  layers.list = layers.list.filter((one) => one.id !== layer.id);
  layers.changed = true;
  return undefined;
}

/**
 * Applies a layer command to a draft: undefined when done, the reason when refused, and null for
 * a command that is not about layers.
 */
export function layerInDraft(
  draft: LayerDraft,
  command: string,
  input: Readonly<Record<string, unknown>>,
): string | undefined | null {
  const layers = draft.layers;
  if (
    !command.startsWith("board.layer.") &&
    command !== "board.block.move_to_layer"
  ) return null;
  if (layers === undefined) return "no layers";
  const name = input["name"];
  // Each command checks its input as the core does, and a refusal leaves the draft as it was.
  switch (command) {
    case "board.layer.add": {
      const added = addLayer(layers, name);
      return typeof added === "string" ? added : undefined;
    }
    case "board.layer.rename":
      return renameLayer(layers, name, input["to"]);
    case "board.layer.set_hidden":
      return flagLayer(layers, name, "hidden", input["hidden"]);
    case "board.layer.set_locked":
      return flagLayer(layers, name, "locked", input["locked"]);
    case "board.layer.arrange":
      return arrangeLayer(layers, name, input["to"], input["place"]);
    case "board.layer.remove":
      return removeLayer(layers, name);
    case "board.block.move_to_layer":
      return moveToLayer(draft, layers, input["ids"], input["layer"]);
    default:
      return `no command ${command}`;
  }
}
