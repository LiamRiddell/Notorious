/**
 * @module
 * `app.settings.open` and `app.settings.find` (design 4.2.6, #1733): open Settings at a section or
 * at one setting by its id, and search the settings by their words. Both change only the person's
 * own screen, so they are view commands, and so MCP tools as well as the palette's rows.
 */
import type { ViewCommand } from "./registry.ts";
import { object, oneOf, optional, text } from "./schema.ts";

/**
 * The sections of Settings, by id, as the sidebar lists them.
 */
export const SETTINGS_SECTION_IDS = [
  "general",
  "appearance",
  "numbers",
  "keyboard",
  "privacy",
  "agents",
  "vault",
  "storage",
  "labs",
  "about",
] as const;

/**
 * The longest search read, in characters: a longer query is cut to this, never refused.
 */
export const MAX_SETTINGS_QUERY = 256;

/**
 * The longest search the command accepts, in characters. It is far above what is read, so a
 * hostile query is cut and finds nothing, and is not refused (design 4.2.6).
 */
export const MAX_SETTINGS_INPUT = 10_000;

/**
 * The input of `app.settings.open`: the section to show and the setting to bring to the front in
 * it, both optional. A setting id names the section it lives in, so `section` may be left out.
 */
export const SETTINGS_OPEN_INPUT = object({
  section: optional(oneOf(SETTINGS_SECTION_IDS, "The section to open")),
  setting: optional(text({
    max: 64,
    pattern: /^[a-z][a-zA-Z0-9]*$/,
    description: "The setting to show and flash, by its id (for example wheel or theme)",
  })),
});

/**
 * The input of `app.settings.find`: the words to search the settings for.
 */
export const SETTINGS_FIND_INPUT = object({
  query: text({
    max: MAX_SETTINGS_INPUT,
    description:
      "Words from a setting's name or description; plain text, never a pattern; only the first 256 characters are read",
  }),
});

/**
 * The command that opens Settings at a section or a setting.
 */
export const SETTINGS_OPEN_COMMAND:
  & ViewCommand<
    {
      readonly section?: (typeof SETTINGS_SECTION_IDS)[number] | undefined;
      readonly setting?: string | undefined;
    }
  >
  & { readonly name: "app.settings.open" } = {
    kind: "view",
    name: "app.settings.open",
    title: "Open Settings",
    description: "Shows Settings in place of the board or Home. `section` picks the section; " +
      "`setting` names one setting by its id (use `app.settings.find` to list ids) and shows its " +
      "section with the row flashed; with neither it opens General. Changes only the person's " +
      "own screen.",
    effect: "write",
    input: SETTINGS_OPEN_INPUT,
  };

/**
 * The command that searches the settings and shows the first match.
 */
export const SETTINGS_FIND_COMMAND: ViewCommand<{ readonly query: string }> & {
  readonly name: "app.settings.find";
} = {
  kind: "view",
  name: "app.settings.find",
  title: "Find a setting",
  description: "Searches the settings by the words of their names and descriptions (plain text, " +
    "at most 256 characters; the query is never read as a pattern) and shows the first match " +
    "with its row flashed. Answers nothing found by showing Settings with the search empty-handed. " +
    "Changes only the person's own screen.",
  effect: "write",
  input: SETTINGS_FIND_INPUT,
};
