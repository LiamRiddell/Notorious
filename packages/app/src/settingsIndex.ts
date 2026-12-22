/**
 * @module
 * The settings a person can find by their words (design 4.2.6, #1733): one entry for each setting
 * Settings draws, with the section it lives in and the messages that name and describe it. The
 * search reads plain words in the language shown; nothing in a query is ever read as a pattern.
 * `app.settings.find` and the Find a setting field both end here, and `app.settings.open` names an
 * entry by its id.
 */
import type { SettingsSection } from "./settingsScreen.tsx";
import type { MessageId } from "./messages/english.ts";
import { featureChoiceIsOn } from "./blocks/pluginRows.ts";

/**
 * A setting: its stable id (what an agent names), its section, its name and its description.
 */
export interface SettingEntry {
  readonly id: string;
  readonly section: SettingsSection;
  readonly title: MessageId;
  readonly description?: MessageId;
}

/**
 * Every setting Settings draws, in the order of its sections and its page.
 */
export const SETTING_ENTRIES: readonly SettingEntry[] = Object.freeze([
  {
    id: "language",
    section: "general",
    title: "settings.language.title",
    description: "settings.language.description",
  },
  { id: "launch", section: "general", title: "settings.launch.title" },
  { id: "close", section: "general", title: "settings.close.title" },
  { id: "theme", section: "appearance", title: "settings.theme.title" },
  {
    id: "motion",
    section: "appearance",
    title: "settings.motion.title",
    description: "settings.motion.description",
  },
  { id: "contrast", section: "appearance", title: "settings.contrast.title" },
  { id: "rates", section: "numbers", title: "settings.rates.title" },
  { id: "spelling", section: "keyboard", title: "settings.spelling.title" },
  { id: "singleKeys", section: "keyboard", title: "settings.singleKeys.title" },
  { id: "precise", section: "appearance", title: "settings.precise.title" },
  { id: "wheel", section: "keyboard", title: "settings.wheel.title" },
  { id: "previews", section: "privacy", title: "settings.previews.title" },
  { id: "updates", section: "privacy", title: "settings.updates.title" },
  {
    id: "history",
    section: "vault",
    title: "settings.history.title",
    description: "settings.history.description",
  },
]);

/**
 * Whether a section of Settings may be offered now: no feature held back names it as the panel
 * `settings.<section>` (ADR-0421). Numbers is held for the MVP, so its section, its settings and
 * its search results are not offered.
 */
export function sectionIsShown(section: string): boolean {
  return featureChoiceIsOn("panel", `settings.${section}`);
}

/**
 * The longest query read, in characters: the same cut as the command's schema, so a longer query
 * is shortened and never refused.
 */
export const MAX_SETTING_QUERY = 256;

/**
 * The setting with `id`, or undefined for any other text (a prototype name included).
 */
export function settingEntry(id: string): SettingEntry | undefined {
  return SETTING_ENTRIES.find((entry) => entry.id === id && sectionIsShown(entry.section));
}

/**
 * The settings whose name or description holds `query`, best first: a name that starts with the
 * words, then a name that holds them, then a description that does. A query that is empty or only
 * spaces finds nothing. The words are matched as plain text in lower case, so a regular
 * expression's characters are just characters.
 */
export function findSettings(
  query: string,
  say: (message: MessageId) => string,
): readonly SettingEntry[] {
  const words = query.slice(0, MAX_SETTING_QUERY).trim().toLocaleLowerCase();
  if (words === "") return [];
  const ranked: { readonly entry: SettingEntry; readonly rank: number }[] = [];
  for (const entry of SETTING_ENTRIES) {
    if (!sectionIsShown(entry.section)) continue;
    const title = say(entry.title).toLocaleLowerCase();
    const description = entry.description === undefined
      ? ""
      : say(entry.description).toLocaleLowerCase();
    if (title.startsWith(words)) ranked.push({ entry, rank: 0 });
    else if (title.includes(words)) ranked.push({ entry, rank: 1 });
    else if (description.includes(words)) ranked.push({ entry, rank: 2 });
  }
  // The sort is stable, so equal ranks keep the page's order.
  return ranked.sort((one, other) => one.rank - other.rank).map((match) => match.entry);
}
