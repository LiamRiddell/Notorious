/**
 * @module
 * Templates (#228, ADR-0232): blocks a person saved from a board to place again, kept by the vault
 * for everyone who works in it. A template is an id, a name of 1 to 120 characters shown as
 * written, a description of at most 500, the fragment of its blocks (a `.json` blob, the same
 * fragment a copy makes) and, when the window could paint it, a preview picture (a `.png` blob).
 * A vault keeps at most MAX_TEMPLATES.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected blocks"] -->|"vault.template.save"| BLOBS["Fragment and preview blobs"]
 *   BLOBS --> TREE["The vault's tree: templates"]
 *   TREE -->|"vault.template.read"| PASTE["board.blocks.paste at the view's middle"]
 * ```
 */
import { type InferReadonly, refine } from "@notorious/validation";
import { list, number, object, optional, text } from "./schema.ts";
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { ITEM_ID_PATTERN } from "./collaboration.ts";

/**
 * The most templates one vault keeps.
 */
export const MAX_TEMPLATES = 200;

/**
 * The longest template name, in characters.
 */
export const MAX_TEMPLATE_NAME = 120;

/**
 * The longest template description, in characters.
 */
export const MAX_TEMPLATE_DESCRIPTION = 500;

/**
 * The longest fragment text a template is saved with: the most text a fragment holds, ten million
 * characters, with room for its blocks' fields.
 */
export const MAX_TEMPLATE_FRAGMENT = 64 * 1024 * 1024;

/**
 * A template's id: letters, digits, `_` and `-`, as a block's.
 */
export const TEMPLATE_ID = text({
  max: 64,
  pattern: ITEM_ID_PATTERN,
  description: "A template's id",
});

/**
 * Whether text is shown as written: no hidden characters (controls, zero-width and other invisible
 * characters, direction overrides, half of a broken character) and no spaces at its ends.
 */
function plainText(value: string): boolean {
  if (value.trim() !== value) return false;
  return Array.from(value).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * A template's name: 1 to MAX_TEMPLATE_NAME characters, shown as written.
 */
export const TEMPLATE_NAME = refine(
  text({ min: 1, max: MAX_TEMPLATE_NAME, description: "The template's name, 1 to 120 characters" }),
  plainText,
  "must have no hidden characters and no spaces at its ends",
);

/**
 * A template's description: at most MAX_TEMPLATE_DESCRIPTION characters, shown as written; empty
 * for none.
 */
export const TEMPLATE_DESCRIPTION = refine(
  text({
    max: MAX_TEMPLATE_DESCRIPTION,
    description: "What the template is for, at most 500 characters",
  }),
  (value) => value === "" || plainText(value),
  "must have no hidden characters and no spaces at its ends",
);

/**
 * The blob that holds a template's fragment: its SHA-256 and `.json`.
 */
export const TEMPLATE_FRAGMENT_BLOB = text({ max: 69, pattern: /^[0-9a-f]{64}\.json$/ });

/**
 * The blob that holds a template's preview picture: its SHA-256 and `.png`.
 */
export const TEMPLATE_PREVIEW_BLOB = text({ max: 68, pattern: /^[0-9a-f]{64}\.png$/ });

/**
 * One template as it travels: its id, name, description, how many blocks it holds and its preview
 * picture's blob, when it has one. Its fragment is read on its own, with `vault.template.read`.
 */
export const TEMPLATE = object({
  id: TEMPLATE_ID,
  name: TEMPLATE_NAME,
  description: TEMPLATE_DESCRIPTION,
  blocks: number({ min: 1, max: 1e6, whole: true }),
  preview: optional(TEMPLATE_PREVIEW_BLOB),
});

/**
 * One template as it travels.
 */
export type Template = InferReadonly<typeof TEMPLATE>;

/**
 * A vault's templates, by name, as the app snapshot sends them.
 */
export const TEMPLATES = list(TEMPLATE, { max: MAX_TEMPLATES });

/**
 * What `vault.template.read` answers: the template's fragment, as the JSON text it was saved as,
 * for `board.blocks.paste`.
 */
export const TEMPLATE_FRAGMENT_ANSWER = object({ fragment: text({ max: MAX_TEMPLATE_FRAGMENT }) });

/**
 * What `vault.template.list` answers: the vault's own templates by name, and the built-in starter
 * templates (ids starting `builtin-`), each without its blocks.
 */
export const TEMPLATE_LIST_ANSWER = object({
  templates: TEMPLATES,
  builtIn: list(TEMPLATE, { max: MAX_TEMPLATES }),
});
