/**
 * @module
 * Style presets (#223, ADR-0233): named styles a vault keeps for everyone who works in it, as
 * the reference whiteboard's Styles are. A preset is an id, a name, the kind of block it was saved
 * from and the style that block showed, every field its kind declares (`board.style.copy`'s
 * answer). Applying one is pasting its style (`board.style.paste`): each block takes only the
 * fields its kind takes, as one change. A vault keeps at most MAX_STYLE_PRESETS, listed by name.
 * Two presets never share a name that reads the same: names follow brand colors' rule
 * (BRAND_COLOR_NAME) and are compared as tag names are (`tagNameKey`), so "Callout", "CALLOUT" and
 * "Саllout" (with a Cyrillic С) are one.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["A selected block"] -->|"Save style as preset"| PRESET["The vault's tree: stylePresets"]
 *   PRESET --> LIST["STYLE_PRESETS: by name, 50 at most"]
 *   LIST -->|"Apply preset"| PASTE["board.style.paste: one change"]
 * ```
 */
import { type InferReadonly, list, object, refine, text } from "@notorious/validation";
import { ITEM_ID_PATTERN } from "./collaboration.ts";
import { BRAND_COLOR_NAME } from "./brandColor.ts";
import { BLOCK_STYLE } from "./style.ts";
import { tagNameKey } from "./blockTag.ts";

/**
 * The most style presets one vault keeps.
 */
export const MAX_STYLE_PRESETS = 50;

/**
 * A style preset's id: letters, digits, `_` and `-`, as a block's.
 */
export const STYLE_PRESET_ID = text({
  max: 64,
  pattern: ITEM_ID_PATTERN,
  description: "A style preset's id",
});

/**
 * A style preset's name: 1 to 64 characters with no hidden characters and no spaces at its ends,
 * as a brand color's.
 */
export const STYLE_PRESET_NAME = BRAND_COLOR_NAME;

/**
 * The kind of block a preset was saved from: a block kind's name, never a member every object has.
 */
export const STYLE_PRESET_KIND = refine(
  text({
    max: 32,
    pattern: /^[A-Za-z][A-Za-z0-9]{0,31}$/,
    description: "The kind of block the style was saved from, such as sticky or shape",
  }),
  (name) => !(name in Object.prototype),
  "must not name a member every object has",
);

/**
 * One style preset as it travels: its id, its name, the kind it was saved from and its style.
 */
export const STYLE_PRESET = object({
  id: STYLE_PRESET_ID,
  name: STYLE_PRESET_NAME,
  kind: STYLE_PRESET_KIND,
  style: BLOCK_STYLE,
});

/**
 * One style preset as it travels.
 */
export type StylePreset = InferReadonly<typeof STYLE_PRESET>;

/**
 * A vault's style presets by name, as the app snapshot sends them.
 */
export const STYLE_PRESETS = list(STYLE_PRESET, { max: MAX_STYLE_PRESETS });

/**
 * The preset among `presets` whose name reads as `name` (any case, any look-alike), leaving out
 * the one with id `except`; undefined for none.
 */
export function stylePresetNamed(
  presets: readonly Pick<StylePreset, "id" | "name">[],
  name: string,
  except?: string,
): Pick<StylePreset, "id" | "name"> | undefined {
  const key = tagNameKey(name);
  return presets.find((preset) => preset.id !== except && tagNameKey(preset.name) === key);
}

/**
 * Orders presets by name as tag names compare (any case, any look-alike), then by the name as
 * written, then by id, so every replica lists them alike.
 */
export function byPresetName(
  first: Pick<StylePreset, "id" | "name">,
  second: Pick<StylePreset, "id" | "name">,
): number {
  const one = tagNameKey(first.name);
  const other = tagNameKey(second.name);
  if (one !== other) return one < other ? -1 : 1;
  if (first.name !== second.name) return first.name < second.name ? -1 : 1;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}
