/**
 * @module
 * The page's watchdog line to its host (#1275, ADR-0324): one bound function, `notoriousWatch`,
 * that the page calls with a beat every second, a report of an error it caught, or word that it
 * is leaving (a reload it chose, the window closing). The host answers a beat with whether it
 * reloaded the page to recover it, so the page says so in its banner, and whether it stopped
 * reloading it; it answers a report with what it did about it. The host reads every message
 * through its own schema (`apps/desktop/pageWatchdog.ts`); the error a report carries is read as
 * an error's wire form (`fromWire`), so the page cannot claim a recovery its code
 * does not have. This file holds no code but constants and types, so both of the page's scripts
 * may import it without carrying the validation library twice.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Host
 *   Page->>Host: beat, visible, every second
 *   Host-->>Page: recovered, stopped
 *   Page->>Host: report, the error's wire form
 *   Host-->>Page: did: none, retry, reload-page or stopped
 *   Note over Host: no beat for 5 s (3 min hidden): reload, at most 3 in a minute
 * ```
 */
/**
 * The name of the bound function the page calls with each watchdog message.
 */
export const PAGE_WATCH_BINDING = "notoriousWatch";

/**
 * How often the page beats, in milliseconds.
 */
export const PAGE_BEAT_MS = 1_000;

/**
 * How long a shown page may go without a beat before its host reloads it, in milliseconds.
 */
export const PAGE_SILENT_MS = 5_000;

/**
 * How long a page whose last beat said it was hidden may go without a beat before its host
 * reloads it, in milliseconds: the webview slows a hidden page's timers to as little as once a
 * minute.
 */
export const PAGE_HIDDEN_SILENT_MS = 180_000;

/**
 * How long a window's page may take to load, from the moment the window is told to load it, before
 * its host loads it again, in milliseconds (ADR-0664). The watch otherwise starts with the page's
 * first beat, so a page that never loads would never be watched. The slowest loads seen were 9.6
 * seconds in WSL and 4.6 seconds on a Windows runner with no graphics card; 45 seconds is about
 * five times the slowest, long enough for a slow disk, a first run that scans the 9 MB page, or
 * a web view that starts late, and short enough that a person is not left looking at an empty
 * window for a minute.
 */
export const PAGE_FIRST_LOAD_MS = 45_000;

/**
 * How many times a window loads its first page before the host gives up and shows a notice: the
 * first load and two more. The loads that follow count against `PAGE_RELOADS_PER_MINUTE` as
 * well, so a page cannot be loaded in a loop; with `PAGE_FIRST_LOAD_MS` each, a page that never
 * loads is given up on after 135 seconds, inside the three minutes a start-up check waits.
 */
export const PAGE_FIRST_LOAD_TRIES = 3;

/**
 * How many recovery reloads a page gets in a minute; the next failure stops it on the crash
 * screen rather than reloading it again.
 */
export const PAGE_RELOADS_PER_MINUTE = 3;

/**
 * The codes a page may report: a region replaced by its card, an error nothing handled while
 * the page ran on, and the page that can no longer run. The host refuses any other.
 */
export const PAGE_REPORT_CODES = ["region.failed", "page.unhandled", "page.failed"] as const;

/**
 * One code a page may report.
 */
export type PageReportCode = (typeof PAGE_REPORT_CODES)[number];

/**
 * What the host did about a report: nothing (the page runs on), drew the region again on Try
 * again (`retry`), reloaded the page with its state, or stopped reloading it after three in a
 * minute, so the page shows the crash screen.
 */
export const PAGE_WATCH_ACTIONS = ["none", "retry", "reload-page", "stopped"] as const;

/**
 * One thing the host did about a report.
 */
export type PageWatchAction = (typeof PAGE_WATCH_ACTIONS)[number];

/**
 * The host's answer to a beat: whether this load of the page follows a reload the host made to
 * recover it, told once, and whether the host has stopped reloading it.
 */
export interface PageBeatAnswer {
  readonly recovered: boolean;
  readonly stopped: boolean;
}

/**
 * The host's answer to a report.
 */
export interface PageReportAnswer {
  readonly did: PageWatchAction;
}

/**
 * The session storage key the page keeps its view under, for a reload to open with: the board
 * shown, its selection and its open panel (`pageKeep.ts` in the app).
 */
export const PAGE_KEPT_KEY = "notorious.kept";

/**
 * How long a kept view is taken back after the beat that kept it, in milliseconds.
 */
export const PAGE_KEPT_FOR_MS = 120_000;

/**
 * The most blocks a kept selection holds; a larger one keeps its first.
 */
export const MAX_KEPT_SELECTION = 1_000;

/**
 * The panels a kept view can open, and `none`.
 */
export const KEPT_PANELS = ["layers", "comments", "frames", "activity", "history", "none"] as const;

/**
 * One panel a kept view can open, or none.
 */
export type KeptPanel = (typeof KEPT_PANELS)[number];

/**
 * The session storage key the page keeps the screen under while no board is shown: Settings and
 * its section, or Home and how far it is scrolled (`pageKeep.ts` in the app).
 */
export const PAGE_KEPT_SCREEN_KEY = "notorious.keptScreen";

/**
 * The Settings sections a kept screen can open; the app's own list of sections is tested to
 * match it.
 */
export const KEPT_SETTINGS_SECTIONS = [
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
 * One Settings section a kept screen can open.
 */
export type KeptSettingsSection = (typeof KEPT_SETTINGS_SECTIONS)[number];

/**
 * The furthest Home can be kept scrolled, in pixels; a larger value is refused as damaged.
 */
export const MAX_KEPT_SCROLL = 10_000_000;
