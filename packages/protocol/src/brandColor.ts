/**
 * @module
 * Brand colors (#221, ADR-0182): the colors a vault keeps for everyone who works in it, each with
 * a name, shown first in every color palette on every board of the vault. A brand color is an id,
 * a name of 1 to 64 characters with no hidden characters and no spaces at its ends, and a hex
 * color, `#rrggbb` in lower case as My colors keeps one. A vault keeps at most MAX_BRAND_COLORS
 * of them, in an order people choose. Two brand colors never share a name that reads the same:
 * names are compared as tag names are (`tagNameKey`), so "Ink", "INK" and "Іnk" (with a Cyrillic
 * І) are one name.
 *
 * A block stores the hex it was given, never the brand color's id, so renaming or removing a
 * brand color never changes a block.
 *
 * ```mermaid
 * flowchart LR
 *   VAULT["The vault's tree: brandColors"] --> LIST["BRAND_COLORS: in their order, 50 at most"]
 *   LIST --> PALETTE["Every palette: brand colors first"]
 *   PALETTE -->|"a person picks one"| BLOCK["The block stores its hex"]
 * ```
 */
import { type InferReadonly, list, object, refine, text } from "@notorious/validation";
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { ITEM_ID_PATTERN } from "./collaboration.ts";
import { MY_COLOR } from "./style.ts";
import { tagNameKey } from "./blockTag.ts";

/**
 * The most brand colors one vault keeps.
 */
export const MAX_BRAND_COLORS = 50;

/**
 * The longest brand color name, in characters.
 */
export const MAX_BRAND_COLOR_NAME = 64;

/**
 * A brand color's id: letters, digits, `_` and `-`, as a block's.
 */
export const BRAND_COLOR_ID = text({
  max: 64,
  pattern: ITEM_ID_PATTERN,
  description: "A brand color's id",
});

/**
 * Whether a brand color name is shown as written: no hidden characters (controls, zero-width and
 * other invisible characters, direction overrides, half of a broken character) and no spaces at
 * its ends.
 */
function plainName(name: string): boolean {
  if (name.trim() !== name) return false;
  return Array.from(name).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * A brand color's name: 1 to MAX_BRAND_COLOR_NAME characters, shown as written.
 */
export const BRAND_COLOR_NAME = refine(
  text({ min: 1, max: MAX_BRAND_COLOR_NAME, description: "The color's name, 1 to 64 characters" }),
  plainName,
  "must have no hidden characters and no spaces at its ends",
);

/**
 * One brand color as it travels: its id, its name and its hex color.
 */
export const BRAND_COLOR = object({ id: BRAND_COLOR_ID, name: BRAND_COLOR_NAME, hex: MY_COLOR });

/**
 * One brand color as it travels.
 */
export type BrandColor = InferReadonly<typeof BRAND_COLOR>;

/**
 * A vault's brand colors in their order, as the app snapshot sends them.
 */
export const BRAND_COLORS = list(BRAND_COLOR, { max: MAX_BRAND_COLORS });

/**
 * The brand color among `colors` whose name reads as `name` (any case, any look-alike), leaving
 * out the one with id `except`; undefined for none.
 */
export function brandColorNamed(
  colors: readonly BrandColor[],
  name: string,
  except?: string,
): BrandColor | undefined {
  const key = tagNameKey(name);
  return colors.find((color) => color.id !== except && tagNameKey(color.name) === key);
}

/**
 * What `vault.brand.color.list` answers: the vault's brand colors in their order.
 */
export const BRAND_COLORS_ANSWER = object({ brandColors: BRAND_COLORS });
