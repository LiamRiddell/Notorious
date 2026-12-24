/**
 * @module
 * The screen a reloaded page opens on while no board is shown (the second half of ADR-0324's kept
 * view, `pageKeep.ts` for the board's half). Settings returned to Home and Home to its top after
 * the development page's reload, because only the board shown, its camera and its panels were kept. The
 * watchdog now also writes the Settings section or Home's scroll offset to the window's session
 * storage with each beat, and the page opens them again through the app's own navigation state
 * (`openSettings`, the Home scroll the home screen takes once), never by driving the page.
 *
 * ```mermaid
 * flowchart LR
 *   BEAT["every beat, no board shown"] --> WRITE["settings section or home scroll, when"]
 *   WRITE --> STORE[("session storage, its own key")]
 *   STORE --> START["the watchdog starts: readKeptScreen, through its schema"]
 *   START --> SETTINGS["openSettings(section)"]
 *   START --> HOME["restoreHome(offset), taken once by Home"]
 * ```
 */
import { check, nullable, number, object, oneOf } from "@notorious/validation";
import {
  KEPT_SETTINGS_SECTIONS,
  type KeptSettingsSection,
  MAX_KEPT_SCROLL,
  PAGE_KEPT_FOR_MS,
} from "@notorious/protocol/pageWatch";

/**
 * The screen as it is kept: the Settings section shown in place of Home, or null for Home, and
 * how far Home is scrolled in pixels.
 */
export interface KeptScreen {
  readonly settings: KeptSettingsSection | null;
  readonly homeScroll: number;
}

/**
 * Builds the schema a kept screen is read through.
 */
function buildSchema() {
  return object({
    settings: nullable(oneOf(KEPT_SETTINGS_SECTIONS)),
    homeScroll: number({ min: 0, max: MAX_KEPT_SCROLL }),
    at: number({ min: 0, max: Number.MAX_SAFE_INTEGER }),
  });
}

/**
 * The schema, built the first time a kept screen is read.
 */
let schema: ReturnType<typeof buildSchema> | null = null;

/**
 * `value`, as the watchdog read it from session storage, when it is a kept screen kept within
 * `PAGE_KEPT_FOR_MS` of `now`; anything else (damaged, hostile, stale, from the future) is null.
 */
export function readKeptScreen(value: unknown, now: number): KeptScreen | null {
  schema ??= buildSchema();
  const read = check(schema, value, "keptScreen");
  if (!read.ok) return null;
  const age = now - read.value.at;
  if (age < 0 || age > PAGE_KEPT_FOR_MS) return null;
  return { settings: read.value.settings, homeScroll: read.value.homeScroll };
}
