/**
 * @module
 * The Find a setting field at the top of Settings' sidebar (design 4.2.6, #1733): typing filters
 * the sections to those holding a match and outlines the matching rows, Enter goes to the first
 * match and flashes its row, Escape empties the field (and only then leaves Settings), and Ctrl+F
 * focuses it. `app.settings.find` and `app.settings.open` drive the same state.
 */
import { type ReactNode, useEffect, useMemo } from "react";
import { Nui } from "@notorious/ui/kit";
import type { Translate } from "./language.ts";
import { useTranslate } from "./language.ts";
import { findSettings, type SettingEntry } from "./settingsIndex.ts";
import { useSettingsFocus } from "./settingsFocusStore.ts";
import { flashSetting } from "./settingsFlash.ts";
import { foreignEvent } from "./keyboard/eventOrigin.ts";
import type { SettingsSection } from "./settingsScreen.tsx";

/**
 * The id of the field, which Ctrl+F focuses.
 */
export const FIND_SETTING_ID = "settings-find";

/**
 * What the field found: the words, the settings they match, and which sections hold a match.
 */
export interface FoundSettings {
  readonly query: string;
  readonly matches: readonly SettingEntry[];
  /**
   * Whether `section` is listed: always without a query, else only where a setting matched.
   */
  keeps(section: SettingsSection): boolean;
}

/**
 * Whether a press in the field empties it: Escape outside an input method's composition, while
 * the field holds something.
 */
export function emptiesFind(key: string, query: string, composing: boolean): boolean {
  return (key === "Escape" || key === "Esc") && !composing && query !== "";
}

/**
 * The window listener for Ctrl+F on Settings, which moves the keyboard to the find field. It
 * ignores a press that came out of a tool's shadow root (ADR-0566 addendum).
 */
export function findFieldListener(focusField: () => void): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (foreignEvent(event)) return;
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
    if (event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    focusField();
  };
}

/**
 * Reads the field's words, finds what they match, outlines the matching rows of the section
 * shown, plays a requested flash, and lets Ctrl+F focus the field.
 */
export function useSettingsFind(translate: Translate, section: SettingsSection): FoundSettings {
  const query = useSettingsFocus((state) => state.query);
  const flash = useSettingsFocus((state) => state.flash);
  const matches = useMemo(() => findSettings(query, translate), [query, translate]);
  const ids = matches.map((entry) => entry.id).join(",");
  // The matching rows of the section shown are outlined; the others are not.
  useEffect(() => {
    const rows = Array.from(document.querySelectorAll("[data-setting]"));
    for (const row of rows) {
      const id = row.getAttribute("data-setting") ?? "";
      row.toggleAttribute("data-found", ids.split(",").includes(id));
    }
    return () => rows.forEach((row) => row.removeAttribute("data-found"));
  }, [ids, section]);
  // A jump to a setting scrolls its row into view and flashes it.
  useEffect(() => flash === null ? undefined : flashSetting(flash.setting), [flash, section]);
  // The flash is not asked for again when Settings is opened later.
  useEffect(() => () => useSettingsFocus.getState().clearFlash(), []);
  useEffect(() => {
    const focusField = findFieldListener(() => document.getElementById(FIND_SETTING_ID)?.focus());
    globalThis.addEventListener("keydown", focusField);
    return () => globalThis.removeEventListener("keydown", focusField);
  }, []);
  return {
    query,
    matches,
    keeps: (candidate) =>
      query.trim() === "" || matches.some((entry) => entry.section === candidate),
  };
}

/**
 * The field and, when nothing matches, the sentence that says so.
 */
export function FindSetting(
  props: { readonly found: FoundSettings; readonly choose: (section: SettingsSection) => void },
): ReactNode {
  const translate = useTranslate();
  const { found } = props;
  const none = found.query.trim() !== "" && found.matches.length === 0;
  return (
    <div className="flex flex-col gap-[var(--space-2)]">
      <Nui.Input
        id={FIND_SETTING_ID}
        type="search"
        icon="search"
        placeholder={translate("settings.find.label")}
        aria-label={translate("settings.find.label")}
        value={found.query}
        maxLength={256}
        onChange={(event) => useSettingsFocus.getState().setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (emptiesFind(event.key, found.query, event.nativeEvent.isComposing)) {
            // Escape empties the field first; in an empty one it leaves Settings.
            event.preventDefault();
            useSettingsFocus.getState().setQuery("");
            return;
          }
          const first = found.matches[0];
          if (event.key !== "Enter" || event.nativeEvent.isComposing || first === undefined) return;
          event.preventDefault();
          props.choose(first.section);
          useSettingsFocus.getState().show(first.id);
        }}
      />
      {none
        ? <p className="text-small m-0 text-muted-foreground">{translate("settings.find.none")}</p>
        : null}
    </div>
  );
}
