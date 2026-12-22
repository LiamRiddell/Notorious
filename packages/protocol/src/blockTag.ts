/**
 * @module
 * Tags (#231, ADR-0123): named, colored labels a board keeps in one list and a block carries by
 * id, as the reference whiteboard's sticky tags. A tag is an id, a name of 1 to 60 characters with
 * no hidden characters and no spaces at its ends, and a palette color's name. A board holds at most
 * MAX_BOARD_TAGS of them and a block at most MAX_BLOCK_TAGS. Two tags never share a name that
 * reads the same: `tagNameKey` folds case, compatibility forms and the Cyrillic and Greek letters
 * that look Latin, so "Risk", "RISK" and "Rіsk" (with a Cyrillic і) are one name.
 */
import { type InferReadonly, list, object, refine, text } from "@notorious/validation";
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { ITEM_ID_PATTERN } from "./collaboration.ts";

/**
 * The longest tag name, in characters.
 */
export const MAX_TAG_NAME = 60;

/**
 * The most tags one block carries, as the reference whiteboard's stickies.
 */
export const MAX_BLOCK_TAGS = 8;

/**
 * The most tags one board keeps.
 */
export const MAX_BOARD_TAGS = 2_000;

/**
 * A tag's id: letters, digits, `_` and `-`, as a block's.
 */
export const TAG_ID = text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A tag's id" });

/**
 * Whether a tag name is shown as written: no hidden characters (controls, zero-width and other
 * invisible characters, direction overrides, half of a broken character) and no spaces at its
 * ends.
 */
function plainName(name: string): boolean {
  if (name.trim() !== name) return false;
  return Array.from(name).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * A tag's name: 1 to MAX_TAG_NAME characters, shown as written.
 */
export const TAG_NAME = refine(
  text({ min: 1, max: MAX_TAG_NAME, description: "The tag's name, 1 to 60 characters" }),
  plainName,
  "must have no hidden characters and no spaces at its ends",
);

/**
 * A tag's color: a palette color's name (`red`, `light_blue`), which the board checks against
 * its palette.
 */
export const TAG_COLOR = text({
  max: 24,
  pattern: /^[a-z]+(?:_[a-z]+)*$/,
  description: "A palette color's name, such as red or light_blue",
});

/**
 * One tag as it travels: its id, name and color.
 */
export const TAG = object({ id: TAG_ID, name: TAG_NAME, color: TAG_COLOR });

/**
 * One tag as it travels.
 */
export type Tag = InferReadonly<typeof TAG>;

/**
 * A board's tags as a read answers them.
 */
export const BOARD_TAGS = list(TAG, { max: MAX_BOARD_TAGS });

/**
 * A block's tags by id, as a read and an add carry them.
 */
export const BLOCK_TAGS = list(TAG_ID, { max: MAX_BLOCK_TAGS, unique: true });

/**
 * Cyrillic and Greek letters that read as a Latin letter, folded to it so a look-alike name is the
 * same name.
 */
const LOOK_ALIKES: ReadonlyMap<string, string> = new Map([
  ["а", "a"],
  ["в", "b"],
  ["е", "e"],
  ["ё", "e"],
  ["к", "k"],
  ["м", "m"],
  ["н", "h"],
  ["о", "o"],
  ["р", "p"],
  ["с", "c"],
  ["т", "t"],
  ["у", "y"],
  ["х", "x"],
  ["і", "i"],
  ["ї", "i"],
  ["ј", "j"],
  ["ѕ", "s"],
  ["ԁ", "d"],
  ["ԛ", "q"],
  ["ԝ", "w"],
  ["α", "a"],
  ["β", "b"],
  ["ε", "e"],
  ["η", "n"],
  ["ι", "i"],
  ["κ", "k"],
  ["ν", "v"],
  ["ο", "o"],
  ["ρ", "p"],
  ["τ", "t"],
  ["υ", "u"],
  ["χ", "x"],
  ["ζ", "z"],
]);

/**
 * The form two tag names are compared in: compatibility forms joined (NFKC), lower case, and every
 * Cyrillic or Greek look-alike as its Latin letter. Equal keys are one name.
 */
export function tagNameKey(name: string): string {
  const known = NAME_KEYS.get(name);
  if (known !== undefined) return known;
  const folded = name.normalize("NFKC").toLowerCase();
  const key = Array.from(folded, (character) => LOOK_ALIKES.get(character) ?? character).join("");
  // A board compares every tag's name with a new one, so each name's key is kept, a few thousand
  // at most.
  if (NAME_KEYS.size >= MAX_NAME_KEYS) NAME_KEYS.clear();
  NAME_KEYS.set(name, key);
  return key;
}

/**
 * The most name keys kept at once.
 */
const MAX_NAME_KEYS = 4_096;

/**
 * Each name's key as last worked out, by name.
 */
const NAME_KEYS = new Map<string, string>();

/**
 * How names are ordered: as English readers sort them, made once since making one costs far more
 * than a comparison.
 */
const NAME_ORDER = new Intl.Collator("en");

/**
 * Orders tags by name as people read them, then by id, so every replica lists them alike.
 */
export function byTagName(first: Tag, second: Tag): number {
  const named = NAME_ORDER.compare(tagNameKey(first.name), tagNameKey(second.name));
  if (named !== 0) return named;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * The tag among `tags` whose name reads as `name` (any case, any look-alike), leaving out `except`;
 * undefined for none.
 */
export function tagNamed(
  tags: readonly Tag[],
  name: string,
  except?: string,
): Tag | undefined {
  const key = tagNameKey(name);
  return tags.find((tag) => tag.id !== except && tagNameKey(tag.name) === key);
}
