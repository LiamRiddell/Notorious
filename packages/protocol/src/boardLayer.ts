/**
 * @module
 * Layers (#135, ADR-0134): named sheets a board stacks its blocks on, as the reference whiteboard's
 * Layers panel. A layer is an id, a name of 1 to 100 characters with no hidden characters and no
 * spaces at its ends, a stacking key that orders it among the others, and whether it is hidden or
 * locked for everyone. A board always has the Default layer, which can be renamed and moved but
 * never hidden, locked or removed, and holds at most MAX_LAYERS layers counting it. A block names
 * its layer by id; one naming none, or a layer the board no longer has, is on Default. Two layers
 * never share a name that reads the same: names are compared as tag names are (`tagNameKey`), so
 * "Notes", "NOTES" and "Nоtes" (with a Cyrillic о) are one name.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["A block's layer id"] --> KNOWN{"The board has that layer?"}
 *   KNOWN -->|"yes"| LAYER["That layer"]
 *   KNOWN -->|"no, or none given"| DEFAULT["Default"]
 * ```
 */
import { boolean, type InferReadonly, list, object, refine, text } from "@notorious/validation";
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { ITEM_ID_PATTERN } from "./collaboration.ts";
import { STACK_KEY_VIEW } from "./stackKey.ts";
import { tagNameKey } from "./blockTag.ts";

/**
 * The longest layer name, in characters.
 */
export const MAX_LAYER_NAME = 100;

/**
 * The most layers one board holds, the Default layer counted.
 */
export const MAX_LAYERS = 200;

/**
 * The id of the layer every board has, which a block naming no layer is on.
 */
export const DEFAULT_LAYER_ID = "default";

/**
 * The Default layer's name until someone renames it.
 */
export const DEFAULT_LAYER_NAME = "Default";

/**
 * A layer's id: letters, digits, `_` and `-`, as a block's.
 */
export const LAYER_ID = text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A layer's id" });

/**
 * Whether a layer name is shown as written: no hidden characters (controls, zero-width and other
 * invisible characters, direction overrides, half of a broken character) and no spaces at its
 * ends.
 */
function plainName(name: string): boolean {
  if (name.trim() !== name) return false;
  return Array.from(name).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * A layer's name: 1 to MAX_LAYER_NAME characters, shown as written.
 */
export const LAYER_NAME = refine(
  text({ min: 1, max: MAX_LAYER_NAME, description: "The layer's name, 1 to 100 characters" }),
  plainName,
  "must have no hidden characters and no spaces at its ends",
);

/**
 * One layer as it travels: its id, its name, its stacking key among the layers (`""` stacks below
 * every keyed layer), and whether it is hidden and locked for everyone.
 */
export const LAYER = object({
  id: LAYER_ID,
  name: LAYER_NAME,
  z: STACK_KEY_VIEW,
  hidden: boolean(),
  locked: boolean(),
});

/**
 * One layer as it travels.
 */
export type Layer = InferReadonly<typeof LAYER>;

/**
 * A board's layers as a read answers them, from the bottom up.
 */
export const BOARD_LAYERS = list(LAYER, { max: MAX_LAYERS });

/**
 * The Default layer as a board that never changed it holds it: at the bottom, shown and unlocked.
 */
export const DEFAULT_LAYER: Layer = Object.freeze({
  id: DEFAULT_LAYER_ID,
  name: DEFAULT_LAYER_NAME,
  z: "",
  hidden: false,
  locked: false,
});

/**
 * Orders layers from the bottom up: the lower key, then the lower id, so every replica stacks two
 * layers made with one key alike.
 */
export function byLayerOrder(first: Layer, second: Layer): number {
  if (first.z !== second.z) return first.z < second.z ? -1 : 1;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * The layer among `layers` whose name reads as `name` (any case, any look-alike), leaving out
 * `except`; undefined for none.
 */
export function layerNamed<Named extends { readonly id: string; readonly name: string }>(
  layers: readonly Named[],
  name: string,
  except?: string,
): Named | undefined {
  const key = tagNameKey(name);
  return layers.find((layer) => layer.id !== except && tagNameKey(layer.name) === key);
}

/**
 * The layer a block naming `id` is on among `layers`: that layer, or Default for none or for a
 * layer `layers` does not hold.
 */
export function layerIdOf(layers: readonly Layer[], id: string | null | undefined): string {
  if (id === null || id === undefined) return DEFAULT_LAYER_ID;
  return layers.some((layer) => layer.id === id) ? id : DEFAULT_LAYER_ID;
}
