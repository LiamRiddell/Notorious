/**
 * @module
 * My colors (#219): the custom colors a person has used, newest first, each once, at most 50,
 * kept by the core in the app data folder as one setting on this computer, for every board of
 * every vault, as the reference whiteboard's customized palette is. Not a vault's: a vault's brand
 * colors are its own (#221). What is read back is checked item by item: a color that is not
 * `#rrggbb` is left out, a repeat read once, and anything that is no list (a corrupt or oversized
 * value) reads as none.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["app.palette.color.add"] --> WITH["withColor: first, once, 50 at most"]
 *   REMOVE["app.palette.color.remove"] --> WITHOUT["withoutColor"]
 *   WITH & WITHOUT --> KEPT["setting palette.colors: JSON"]
 *   KEPT --> READ["readMyColors: checked, corrupt reads as none"]
 * ```
 */
import { MAX_MY_COLORS, MY_COLOR } from "@notorious/protocol";
import { check, checkJson, unknownValue } from "@notorious/validation";

/**
 * The setting My colors are kept under.
 */
export const MY_COLORS_SETTING = "palette.colors";

/**
 * The most characters of the kept value read: more than 50 colors take, so anything longer is
 * no list this core wrote.
 */
const MAX_KEPT_LENGTH = 1_000;

/**
 * My colors as kept, read back: each item checked, the first of a repeat kept, at most 50; none
 * for a value that is not a JSON list of at most MAX_KEPT_LENGTH characters.
 */
export function readMyColors(value: unknown): readonly string[] {
  if (typeof value !== "string" || value.length > MAX_KEPT_LENGTH) return Object.freeze([]);
  // Text that is not JSON reads as nothing kept.
  const json = checkJson(unknownValue(), value);
  if (!json.ok) return Object.freeze([]);
  const parsed = json.value;
  if (!Array.isArray(parsed)) return Object.freeze([]);
  const colors: string[] = [];
  for (const item of parsed) {
    if (!check(MY_COLOR, item).ok || colors.includes(item)) continue;
    colors.push(item);
    if (colors.length === MAX_MY_COLORS) break;
  }
  return Object.freeze(colors);
}

/**
 * My colors with `color` first, once, the oldest dropped past 50.
 */
export function withColor(colors: readonly string[], color: string): readonly string[] {
  return Object.freeze(
    [color, ...colors.filter((kept) => kept !== color)].slice(0, MAX_MY_COLORS),
  );
}

/**
 * My colors without `color`.
 */
export function withoutColor(colors: readonly string[], color: string): readonly string[] {
  return Object.freeze(colors.filter((kept) => kept !== color));
}
