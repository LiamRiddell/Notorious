/**
 * @module
 * Does what `app.settings.open` and `app.settings.find` ask (design 4.2.6, #1733): shows Settings
 * at a section or at one setting, and searches the settings by their words. They change only this
 * window's screen. A setting that is not known is refused by name; a search that finds nothing
 * shows Settings with the field holding the words and says nothing more, so it never fails.
 */
import { isNotoriousError, NotFoundError } from "@notorious/validation/errors";
import { loadMessages, translate } from "./language.ts";
import { findSettings, MAX_SETTING_QUERY, settingEntry } from "./settingsIndex.ts";
import { useSettingsFocus } from "./settingsFocusStore.ts";
import type { SettingsSection } from "./settingsScreen.tsx";
import { useAppStore } from "./store/appStore.ts";

/**
 * What the settings commands do on the page.
 */
export interface SettingsNavigation {
  /**
   * Shows `section` (General when neither is given) and, for a known `setting`, that setting's
   * section with its row flashed. An unknown setting is refused.
   */
  open(section?: SettingsSection, setting?: string): void;
  /**
   * Shows the first setting `query` finds, with its row flashed and the field holding the words.
   */
  find(query: string): void;
}

/**
 * The settings navigation the page's commands run.
 */
export const settingsNavigation: SettingsNavigation = {
  open: (section, setting) => {
    const focus = useSettingsFocus.getState();
    if (setting !== undefined) {
      const entry = settingEntry(setting);
      if (entry === undefined) {
        throw new NotFoundError({ message: "No setting has that id.", part: "page" });
      }
      focus.setQuery("");
      useAppStore.getState().openSettings(entry.section);
      focus.show(entry.id);
      return;
    }
    focus.setQuery("");
    useAppStore.getState().openSettings(section ?? "general");
  },
  find: (query) => {
    const kept = query.slice(0, MAX_SETTING_QUERY);
    const show = () => {
      const focus = useSettingsFocus.getState();
      const first = findSettings(kept, translate)[0];
      focus.setQuery(kept);
      useAppStore.getState().openSettings(first?.section ?? "general");
      if (first !== undefined) focus.show(first.id);
    };
    // The settings' words are a second script; the search reads them once they are in. When they
    // cannot be had the screen shows ids, which finds nothing, and Settings still opens.
    loadMessages("settings").then(show, (error: unknown) => {
      if (!isNotoriousError(error)) throw error;
      show();
    });
  },
};
