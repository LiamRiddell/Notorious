/**
 * @module
 * How the layer commands plan against a board (#135, ADR-0134). Every command names layers by
 * their name, read in any case and with any look-alike letter as the layer that has it, so a person
 * and an agent name layers the same way and neither needs a layer's id. `board.layer.add` adds a
 * layer at the top, `.rename`, `.arrange`, `.set_hidden` and `.set_locked` change one, and
 * `.remove` takes one off the board (the blocks on it read as on Default; an undo puts them back).
 * `board.block.move_to_layer` puts blocks, and everything they hold, on a layer, adding the layer
 * first when no layer has its name. They are the layers plugin's (ADR-0377): a block added on a layer by
 * its name is the core's (`@notorious/commands`, `namedLayers.ts`), which `namedLayer` comes from.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["A layer's name"] --> FIND{"A layer reads as it?"}
 *   FIND -->|"yes"| LAYER["That layer"]
 *   FIND -->|"no, moving blocks"| NEW["A new layer edit first"]
 *   FIND -->|"no, anything else"| REFUSE["Refused: missing"]
 *   LAYER --> EDITS["layer, layerRemove or blockLayer edits"]
 *   NEW --> EDITS
 * ```
 */
import { CommandError, namedLayer, type PlanBoard as Board } from "@notorious/commands";
import { ARRANGE_TARGETS, keyBetween, keysBetween } from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, DEFAULT_LAYER_ID, layerNamed, MAX_LAYERS } from "@notorious/protocol";

/**
 * Where `board.layer.arrange` takes a layer: to the top or the bottom, or one place up or down.
 */
export type LayerTarget = (typeof ARRANGE_TARGETS)[number];

/**
 * Refuses a name another layer than `except` reads as, with `exists` naming that layer.
 */
function refuseTaken(board: Board, name: string, except?: string): void {
  const same = layerNamed(board.layers(), name, except);
  if (same !== undefined) throw new CommandError("exists", `a layer named ${same.name} exists`);
}

/**
 * The edit that adds a layer named `name` at the top of the board's layers, shown and unlocked,
 * under a new id. Refused with `exists` for a name a layer reads as, and `too_large` when the board
 * holds as many layers as it may.
 */
export function newLayer(board: Board, name: string): BoardOperation {
  refuseTaken(board, name);
  const layers = board.layers();
  if (layers.length >= MAX_LAYERS) {
    throw new CommandError("too_large", `a board holds at most ${MAX_LAYERS} layers`);
  }
  const ids = new Set(layers.map((layer) => layer.id));
  const id = newCopyId("l", (one) => ids.has(one) || one === DEFAULT_LAYER_ID);
  const z = keyBetween(layers.at(-1)?.z ?? null, null);
  if (z === null) throw new CommandError("too_large", "no room above the top layer");
  return { action: "layer", layer: { id, name, z, hidden: false, locked: false } };
}

/**
 * The edit that renames the layer named `name` to `to`; nothing when it is already named that.
 */
export function planLayerRename(board: Board, name: string, to: string): BoardOperation[] {
  const layer = namedLayer(board, name);
  refuseTaken(board, to, layer.id);
  return layer.name === to ? [] : [{ action: "layer", layer: { ...layer, name: to } }];
}

/**
 * The edit that hides or shows the layer named `name` for everyone; nothing when it already is.
 * Refused with `invalid` for hiding Default, which is always shown.
 */
export function planLayerHidden(board: Board, name: string, hidden: boolean): BoardOperation[] {
  const layer = namedLayer(board, name);
  if (layer.hidden === hidden) return [];
  if (layer.id === DEFAULT_LAYER_ID) {
    throw new CommandError("invalid", "the Default layer is always shown");
  }
  return [{ action: "layer", layer: { ...layer, hidden } }];
}

/**
 * The edit that locks or unlocks the layer named `name` for everyone; nothing when it already is.
 * Refused with `invalid` for locking Default, which is never locked.
 */
export function planLayerLocked(board: Board, name: string, locked: boolean): BoardOperation[] {
  const layer = namedLayer(board, name);
  if (layer.locked === locked) return [];
  if (layer.id === DEFAULT_LAYER_ID) {
    throw new CommandError("invalid", "the Default layer is never locked");
  }
  return [{ action: "layer", layer: { ...layer, locked } }];
}

/**
 * The edit that takes the layer named `name` off the board; the blocks on it read as on Default.
 * Refused with `invalid` for Default, which every board keeps.
 */
export function planLayerRemove(board: Board, name: string): BoardOperation[] {
  const layer = namedLayer(board, name);
  if (layer.id === DEFAULT_LAYER_ID) {
    throw new CommandError("invalid", "the Default layer cannot be removed");
  }
  return [{ action: "layerRemove", id: layer.id }];
}

/**
 * The place from the bottom (0) a layer at `from` among `count` goes to for `target`.
 */
function placeFor(target: LayerTarget, from: number, count: number): number {
  switch (target) {
    case "front":
      return count - 1;
    case "back":
      return 0;
    case "forward":
      return Math.min(count - 1, from + 1);
    case "backward":
      return Math.max(0, from - 1);
  }
}

/**
 * The edits that move the layer named `name` to `place` from the bottom (0), or by `target`:
 * nothing when it is there already. The layer takes a key between its new neighbors; when none fits
 * (under a Default that was never moved, or between two keys with no room), every layer takes a
 * new key in the new order, at most MAX_LAYERS edits.
 */
export function planLayerArrange(
  board: Board,
  name: string,
  where: { readonly to?: LayerTarget | undefined; readonly place?: number | undefined },
): BoardOperation[] {
  if ((where.to === undefined) === (where.place === undefined)) {
    throw new CommandError("invalid", "give to or place, not both");
  }
  const layers = board.layers();
  const layer = namedLayer(board, name);
  const from = layers.findIndex((one) => one.id === layer.id);
  const last = layers.length - 1;
  const place = where.to === undefined
    ? Math.min(last, Math.max(0, Math.trunc(where.place ?? 0)))
    : placeFor(where.to, from, layers.length);
  if (place === from) return [];
  const rest = layers.filter((one) => one.id !== layer.id);
  const below = rest[place - 1]?.z ?? null;
  const above = rest[place]?.z ?? null;
  const z = above === "" ? null : keyBetween(below === "" ? null : below, above);
  if (z !== null && (below === null || below < z)) {
    return [{ action: "layer", layer: { ...layer, z } }];
  }
  // No key fits: every layer is keyed again in its new order.
  const order = [...rest.slice(0, place), layer, ...rest.slice(place)];
  const keys = keysBetween(null, null, order.length);
  if (keys === null) throw new CommandError("too_large", "no room to order the layers");
  return order.flatMap((one, at): BoardOperation[] => {
    const key = keys[at] ?? one.z;
    return key === one.z ? [] : [{ action: "layer", layer: { ...one, z: key } }];
  });
}

/**
 * The blocks of `ids` and everything they hold, at any depth, once each: a block moved to a layer
 * takes its contents with it.
 */
function withContents(board: Board, ids: readonly string[]): string[] {
  const children = new Map<string, string[]>();
  for (const block of board.blocks().values()) {
    if (block.parent === null) continue;
    const listed = children.get(block.parent) ?? [];
    listed.push(block.id);
    children.set(block.parent, listed);
  }
  const seen = new Set<string>();
  const pending = [...ids];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    pending.push(...(children.get(next) ?? []));
  }
  return [...seen];
}

/**
 * The edits that put every block of `ids`, and everything each holds, on the layer named `name`:
 * one per block not already naming it, after a new layer's edit when no layer has that name (the
 * menu's New layer, and an agent naming a layer it means to make). Refused with `missing` for a
 * block that is not there.
 */
export function planMoveToLayer(
  board: Board,
  ids: readonly string[],
  name: string,
): BoardOperation[] {
  for (const id of ids) {
    if (!board.hasBlock(id)) throw new CommandError("missing", `ids: no block ${id}`);
  }
  const known = layerNamed(board.layers(), name);
  const added = known === undefined ? newLayer(board, name) : undefined;
  const id = known?.id ?? (added?.action === "layer" ? added.layer.id : DEFAULT_LAYER_ID);
  const target = id === DEFAULT_LAYER_ID ? null : id;
  const moves = withContents(board, ids)
    .filter((block) => (board.storedLayerOf(block) ?? null) !== target)
    .map((block): BoardOperation => ({ action: "blockLayer", id: block, layer: target }));
  return added === undefined ? moves : [added, ...moves];
}
