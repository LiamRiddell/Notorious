/**
 * @module
 * The plugins whose data a board left as it was (#1572, ADR-0358): a board worker answers each
 * one it left, on opening a board and after the plugins change, and the core keeps them, each
 * plugin once with why, for the page's calm banner that says the work is safe. What the worker
 * answers is read through a schema here, and a name that is no plugin's id is dropped, so nothing
 * but a plugin of the table and one of three reasons ever reaches the page's words.
 *
 * ```mermaid
 * flowchart LR
 *   WORKER["Board worker: collaboration.opened, collaboration.plugins"] -->|"left"| POOL["BoardPool.onPluginsLeft"]
 *   POOL --> READ["readLeftReports: the schema, known plugins only"]
 *   READ --> KEPT["PluginsLeft: each plugin once"]
 *   KEPT -->|"the app snapshot's plugins.left"| PAGE["The page's banner"]
 * ```
 */
import { pluginOf } from "@notorious/plugins";
import { check, list, object, oneOf, text } from "@notorious/validation";
import { BOARD_ID_PATTERN, type PluginsView } from "@notorious/protocol";

/**
 * Why a board left a plugin's data as it was.
 */
const REASONS = ["newer", "missing", "failed"] as const;

/**
 * One plugin a board left as it was, as the page is told it.
 */
export type PluginLeftEntry = NonNullable<PluginsView["left"]>[number];

/**
 * The most reports one answer is read for: far more than every plugin of every board a worker
 * holds, and few enough that a hostile answer costs nothing.
 */
const MAX_REPORTS = 1_000;

/**
 * What a board worker answers of the plugins its boards left as they were.
 */
const LEFT_REPORTS = list(
  object({
    board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
    plugin: text({ max: 40, pattern: /^[a-z][A-Za-z]{0,39}$/ }),
    reason: oneOf(REASONS),
  }),
  { max: MAX_REPORTS },
);

/**
 * The plugins a board worker's answer names as left, each a plugin of the table with why; an
 * answer with none (an older worker's, or a hostile one) names none, and a name that is no
 * plugin's id is dropped.
 */
export function readLeftReports(value: unknown): PluginLeftEntry[] {
  const read = check(LEFT_REPORTS, value);
  if (!read.ok) return [];
  return read.value.flatMap((report) =>
    pluginOf(report.plugin) === undefined ? [] : [{ plugin: report.plugin, reason: report.reason }]
  );
}

/**
 * The plugins left as they were on this device since the core started, each once with why.
 */
export class PluginsLeft {
  readonly #kept = new Map<string, PluginLeftEntry>();

  /**
   * Keeps `entries`, answering whether any was new.
   */
  add(entries: readonly PluginLeftEntry[]): boolean {
    let added = false;
    for (const entry of entries) {
      const key = `${entry.plugin}:${entry.reason}`;
      if (this.#kept.has(key)) continue;
      this.#kept.set(key, { plugin: entry.plugin, reason: entry.reason });
      added = true;
    }
    return added;
  }

  /**
   * Every plugin kept, in the order each was first told.
   */
  view(): PluginLeftEntry[] {
    return [...this.#kept.values()];
  }
}
