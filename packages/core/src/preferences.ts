/**
 * @module
 * This device's preferences (docs/product/app-flows.md, S-SETTINGS): what the app does on
 * launch, which theme it draws in, what closing the
 * last window does, whether keys without Ctrl or Alt run board shortcuts, whether exchange
 * rates are fetched for Solve (ADR-0073), whether the minimap shows (#133), and how the board
 * reads the wheel, shows collaborators' cursors and lines blocks up (#148), how the grid is
 * drawn (#149), and whether spelling is checked while text is edited (#212), and whether a dragged block is joined to the one it is
 * dropped near (#508), whether the app checks for updates (#1203), which language the app speaks (`language`, #1057; a stored value that is not a language reads as English), and whether motion is reduced (`motion`, ADR-0412). Each is kept in the app state as `preference.<name>`, changed only through the
 * registered command `app.preference.set`, and read defensively: a value that is missing or not
 * one of its choices reads as the default.
 */
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import {
  PREFERENCE_CHOICES,
  PREFERENCE_NAMES as NAMES,
  type PreferencesView,
} from "@notorious/protocol";
import { check, object, oneOf, withFallback } from "@notorious/validation";
import type { AppState } from "@notorious/vault";

/**
 * Every preference, with its choices, the default first: the Core API's `PREFERENCE_CHOICES`.
 */
export const PREFERENCES = PREFERENCE_CHOICES;

/**
 * A preference's name.
 */
export type PreferenceName = keyof typeof PREFERENCES;

/**
 * Every preference's value: the Core API's `PREFERENCES`.
 */
export type Preferences = PreferencesView;

/**
 * The preferences' names, for the command's schema.
 */
export const PREFERENCE_NAMES: readonly PreferenceName[] = NAMES;

/**
 * The preferences as kept, each read on its own: a value that is missing or not one of its
 * choices reads as the default, without touching the others.
 */
const KEPT = object({
  launch: withFallback(oneOf(PREFERENCES.launch), PREFERENCES.launch[0]),
  theme: withFallback(oneOf(PREFERENCES.theme), PREFERENCES.theme[0]),
  close: withFallback(oneOf(PREFERENCES.close), PREFERENCES.close[0]),
  singleKeys: withFallback(oneOf(PREFERENCES.singleKeys), PREFERENCES.singleKeys[0]),
  exchangeRates: withFallback(oneOf(PREFERENCES.exchangeRates), PREFERENCES.exchangeRates[0]),
  minimap: withFallback(oneOf(PREFERENCES.minimap), PREFERENCES.minimap[0]),
  navigation: withFallback(oneOf(PREFERENCES.navigation), PREFERENCES.navigation[0]),
  wheel: withFallback(oneOf(PREFERENCES.wheel), PREFERENCES.wheel[0]),
  cursors: withFallback(oneOf(PREFERENCES.cursors), PREFERENCES.cursors[0]),
  alignment: withFallback(oneOf(PREFERENCES.alignment), PREFERENCES.alignment[0]),
  bringing: withFallback(oneOf(PREFERENCES.bringing), PREFERENCES.bringing[0]),
  toolbar: withFallback(oneOf(PREFERENCES.toolbar), PREFERENCES.toolbar[0]),
  grid: withFallback(oneOf(PREFERENCES.grid), PREFERENCES.grid[0]),
  spelling: withFallback(oneOf(PREFERENCES.spelling), PREFERENCES.spelling[0]),
  proximity: withFallback(oneOf(PREFERENCES.proximity), PREFERENCES.proximity[0]),
  smartDrawing: withFallback(oneOf(PREFERENCES.smartDrawing), PREFERENCES.smartDrawing[0]),
  linkPreviews: withFallback(oneOf(PREFERENCES.linkPreviews), PREFERENCES.linkPreviews[0]),
  updates: withFallback(oneOf(PREFERENCES.updates), PREFERENCES.updates[0]),
  language: withFallback(oneOf(PREFERENCES.language), PREFERENCES.language[0]),
  motion: withFallback(oneOf(PREFERENCES.motion), PREFERENCES.motion[0]),
  contrast: withFallback(oneOf(PREFERENCES.contrast), PREFERENCES.contrast[0]),
  precise: withFallback(oneOf(PREFERENCES.precise), PREFERENCES.precise[0]),
});

/**
 * Every preference at its default.
 */
const DEFAULTS: Preferences = {
  launch: PREFERENCES.launch[0],
  theme: PREFERENCES.theme[0],
  close: PREFERENCES.close[0],
  singleKeys: PREFERENCES.singleKeys[0],
  exchangeRates: PREFERENCES.exchangeRates[0],
  minimap: PREFERENCES.minimap[0],
  navigation: PREFERENCES.navigation[0],
  wheel: PREFERENCES.wheel[0],
  cursors: PREFERENCES.cursors[0],
  alignment: PREFERENCES.alignment[0],
  bringing: PREFERENCES.bringing[0],
  toolbar: PREFERENCES.toolbar[0],
  grid: PREFERENCES.grid[0],
  spelling: PREFERENCES.spelling[0],
  proximity: PREFERENCES.proximity[0],
  smartDrawing: PREFERENCES.smartDrawing[0],
  linkPreviews: PREFERENCES.linkPreviews[0],
  updates: PREFERENCES.updates[0],
  language: PREFERENCES.language[0],
  motion: PREFERENCES.motion[0],
  contrast: PREFERENCES.contrast[0],
  precise: PREFERENCES.precise[0],
};

/**
 * The app state key a preference is kept under.
 */
export function preferenceKey(name: PreferenceName): string {
  return `preference.${name}`;
}

/**
 * True when `value` is one of the preference's choices.
 */
export function isPreferenceValue(name: PreferenceName, value: unknown): boolean {
  const choices: readonly string[] = PREFERENCES[name];
  return typeof value === "string" && choices.includes(value);
}

/**
 * The language as kept. Nothing kept is the default, `auto`; a value that is kept but is not one
 * of the languages the app ships (one a later version shipped, a removed one, a hostile one)
 * reads as English, never as an error (#1057).
 */
function keptLanguage(stored: unknown): unknown {
  if (stored === undefined || stored === null) return stored;
  return isPreferenceValue("language", stored) ? stored : "en";
}

/**
 * Every preference as kept, the default for anything missing or unknown.
 */
export async function readPreferences(state: AppState): Promise<Preferences> {
  const kept: Record<string, unknown> = {};
  for (const name of PREFERENCE_NAMES) kept[name] = await state.getSetting(preferenceKey(name));
  kept["language"] = keptLanguage(kept["language"]);
  const read = check(KEPT, kept);
  return read.ok ? read.value : DEFAULTS;
}

/**
 * Keeps one preference, refusing a name or a value it does not have.
 */
export async function writePreference(
  state: AppState,
  name: string,
  value: unknown,
): Promise<void> {
  const known = PREFERENCE_NAMES.find((candidate) => candidate === name);
  if (known === undefined) {
    throw new NotFoundError({ message: "There is no such setting", context: { what: "setting" } });
  }
  if (typeof value !== "string" || !isPreferenceValue(known, value)) {
    throw new ArgumentError({
      message: "That is not one of its choices",
      context: { argument: "value" },
    });
  }
  await state.setSetting(preferenceKey(known), value);
}
