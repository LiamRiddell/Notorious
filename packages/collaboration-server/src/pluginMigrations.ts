/**
 * @module
 * Each plugin's own migrations, run by the board worker (#1562, ADR-0358). The core tells every
 * board worker which plugins are on, with each board it opens and again whenever a plugin is turned
 * on or off; the names are read here, each a plugin's id or nothing. Opening a board runs, after
 * the core chain, the steps of every enabled plugin whose stored version is behind; turning a
 * plugin on runs them for every board open on the worker. A plugin that is off is never migrated,
 * so its blocks stay byte for byte as stored.
 *
 * A migration of an open board is a change of the board's own (`BoardActor.writeOwn`): one batch
 * every client hears and the vault keeps, so every replica agrees. A plugin left as it was (its
 * stored version is newer than this build knows, a step is missing, or a step threw) leaves the
 * board untouched and usable, and is logged as a typed error naming the plugin and the reason.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: the plugins on"] -->|"collaboration.open, plugins"| OPEN["Open: core chain, then plugins"]
 *   CORE -->|"collaboration.plugins"| OPENED["Every open board"]
 *   OPEN & OPENED --> RUN["migratePlugins"]
 *   RUN -->|"migrated"| BATCH["One batch: clients and the vault"]
 *   RUN -->|"left"| LOG["Logged, board untouched"]
 * ```
 */
import {
  type CrdtDocument,
  migratePlugins,
  type PluginLeft,
  type PluginMigrationOptions,
  type PluginMigrationResult,
} from "@notorious/model";
import { FormatError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import type { BoardActor } from "./boardActor.ts";
import { NOTHING_TOUCHED } from "./lackedChanges.ts";

/**
 * The most plugin names one message may carry: more than every plugin there is, so a list is
 * never cut, and few enough that a hostile one costs nothing.
 */
export const MAX_PLUGIN_NAMES = 64;

/**
 * What a plugin's name may look like: a plugin's id is a word of letters.
 */
const PLUGIN_NAME = /^[A-Za-z]{1,32}$/;

/**
 * The plugins a message names as on: a list of at most MAX_PLUGIN_NAMES names, each a word of
 * letters. Answers null for anything else, so the message is refused whole and nothing runs. A
 * word that is no plugin's id is kept and matches no plugin when the steps run.
 */
export function readPluginNames(value: unknown): ReadonlySet<string> | null {
  if (!Array.isArray(value) || value.length > MAX_PLUGIN_NAMES) return null;
  const names = new Set<string>();
  for (const name of value) {
    if (typeof name !== "string" || !PLUGIN_NAME.test(name)) return null;
    names.add(name);
  }
  return names;
}

/**
 * Logs a plugin that was left as it was, with why, as a typed error that names no text of the
 * board: the plugin, the reason and the version it was stored in.
 */
function logLeft(board: string, left: PluginLeft): void {
  logError(
    new FormatError({
      code: "migration.plugin-left",
      message: `The ${left.plugin} plugin's data was left as it was (${left.reason})`,
      context: { board: board.slice(0, 26), plugin: left.plugin, reason: left.reason },
      ...(left.reason === "failed" ? { cause: left.cause } : {}),
    }),
  );
}

/**
 * One plugin a board left as it was, as the core is told it (#1572): the board, the plugin's id
 * and why, and nothing of what the board holds or what a step threw, which stays in the log.
 */
export interface PluginLeftReport {
  readonly board: string;
  readonly plugin: string;
  readonly reason: PluginLeft["reason"];
}

/**
 * The plugins `board` left as it was, as the core is told them.
 */
export function leftReports(board: string, left: readonly PluginLeft[]): PluginLeftReport[] {
  return left.map((each) => ({ board, plugin: each.plugin, reason: each.reason }));
}

/**
 * Runs the plugins' steps on a board's document, logging every plugin left as it was, and answers
 * what it did. Never throws: a step that throws is put back by `migratePlugins` and logged here.
 */
export function migrateDocumentPlugins(
  board: string,
  document: CrdtDocument,
  enabled: ReadonlySet<string>,
  options: PluginMigrationOptions = {},
): PluginMigrationResult {
  const result = migratePlugins(document, enabled, options);
  for (const left of result.left) logLeft(board, left);
  return result;
}

/**
 * Runs the plugins' steps on an open board as a change of its own, which every member hears in
 * the next batch and the vault keeps. Answers what it did.
 */
export function migrateOpenBoard(
  actor: BoardActor,
  enabled: ReadonlySet<string>,
  options: PluginMigrationOptions = {},
): PluginMigrationResult {
  let result: PluginMigrationResult = { migrated: [], left: [] };
  // A step's change is a restore point, and no undo planned before it applies after it.
  actor.writeOwn((board) => {
    result = migrateDocumentPlugins(actor.id, board.document, enabled, options);
    return result.migrated.length > 0 ? NOTHING_TOUCHED : null;
  }, true);
  return result;
}
