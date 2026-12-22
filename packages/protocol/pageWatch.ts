/**
 * @module
 * @notorious/protocol/pageWatch: the page's watchdog line to its host (#1275, ADR-0324), the
 * bound function's name, its timings, its codes and its answers.
 */
export {
  KEPT_PANELS,
  KEPT_SETTINGS_SECTIONS,
  type KeptPanel,
  type KeptSettingsSection,
  MAX_KEPT_SCROLL,
  MAX_KEPT_SELECTION,
  PAGE_BEAT_MS,
  PAGE_FIRST_LOAD_MS,
  PAGE_FIRST_LOAD_TRIES,
  PAGE_HIDDEN_SILENT_MS,
  PAGE_KEPT_FOR_MS,
  PAGE_KEPT_KEY,
  PAGE_KEPT_SCREEN_KEY,
  PAGE_RELOADS_PER_MINUTE,
  PAGE_REPORT_CODES,
  PAGE_SILENT_MS,
  PAGE_WATCH_ACTIONS,
  PAGE_WATCH_BINDING,
  type PageBeatAnswer,
  type PageReportAnswer,
  type PageReportCode,
  type PageWatchAction,
} from "./src/pageWatch.ts";
