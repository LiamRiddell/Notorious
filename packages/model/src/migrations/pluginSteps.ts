/**
 * @module
 * Each plugin's own migrations (#1543, ADR-0358, #1717). A board records each data version of a
 * plugin it reached as a grow-only key in `meta`, `plugin.<id>.v.<n>` holding `true`, written by the
 * plugin's step commit; the version is the highest key believed (`versionKeys.ts`), so a merge never
 * takes it backward and a key no step commit of the plugin wrote is left out. The plugin's data
 * version is its package's, joined with its model entry (`pluginVersion`). A plugin in `deferred`
 * (updated since this device's last session) runs no step this session (ADR-0408), and its board is
 * left as it was, unnamed. A plugin's steps run only while the plugin is on and its board is open: a
 * plugin that is off keeps its data in the version it was stored in, untouched, and migrates the
 * first time the board is opened with the plugin on. The core board chain (`registry.ts`) stays
 * for the core format and runs first, always, whatever the plugins say.
 *
 * ```mermaid
 * flowchart TB
 *   OPEN["Board opened"] --> CORE["Core chain: board schema steps"]
 *   CORE --> EACH{"Each plugin, in the table's order"}
 *   EACH -->|"off"| LEFT["Left as stored"]
 *   EACH -->|"on, version current"| NOTHING["Nothing to do"]
 *   EACH -->|"on, version older"| CHAIN["Its steps, one commit"]
 *   EACH -->|"on, stored version newer"| NEWER["Left alone, named"]
 *   CHAIN -->|"a step throws"| BACK["The board goes back, named"]
 * ```
 */
import { type PluginId, pluginOf, PLUGINS, pluginVersion } from "@notorious/plugins";
import { type CrdtDocument, loroOf } from "../crdt.ts";
import { ANY_WITNESS, believedVersions, stepReaches, type VersionWitness } from "../versionKeys.ts";
import { DocumentView, type MigrationRoot } from "./documentView.ts";
import { type PluginStep, pluginSteps } from "./pluginStepTable.ts";

export type { PluginStep } from "./pluginStepTable.ts";

/**
 * Where a plugin was left by a run.
 */
export type PluginLeft =
  | { readonly plugin: PluginId; readonly reason: "newer"; readonly stored: number }
  | { readonly plugin: PluginId; readonly reason: "missing"; readonly stored: number }
  | {
    readonly plugin: PluginId;
    readonly reason: "failed";
    readonly stored: number;
    /**
     * What the step threw, for the caller to hand to the log; never shown to the person.
     */
    readonly cause: unknown;
  };

/**
 * What a run did: the plugins it migrated, by the versions it took them between, and the plugins
 * it left as they were and why.
 */
export interface PluginMigrationResult {
  readonly migrated: readonly {
    readonly plugin: PluginId;
    readonly from: number;
    readonly to: number;
  }[];
  readonly left: readonly PluginLeft[];
}

/**
 * What a run may be told other than the board: the steps (by default the ones the process's
 * plugin packages handed in, `pluginSteps()`), and the version each plugin is to reach (the
 * manifest's by default). A test gives its own.
 */
export interface PluginMigrationOptions {
  readonly steps?: readonly PluginStep[];
  readonly targets?: ReadonlyMap<PluginId, number>;
  /**
   * The plugins whose steps wait for the next session: updated since this device last ran.
   */
  readonly deferred?: ReadonlySet<string>;
  /**
   * The vault's device ledger, which says which version keys to believe.
   */
  readonly witness?: VersionWitness;
}

/**
 * The key data version `version` of a plugin is kept under in a board's `meta`.
 */
export function pluginVersionKey(plugin: PluginId, version: number): string {
  return `plugin.${plugin}.v.${version}`;
}

/**
 * Whether a commit message is the plugin's step commit reaching `version`.
 */
function isStepOf(plugin: PluginId): (message: string, version: number) => boolean {
  return (message, version) => stepReaches(message, `plugin.${plugin}:`, version);
}

/**
 * The version a board records for a plugin: the highest version key `witness` believes, or 1 for a
 * plugin the board holds no key of (every plugin's data starts there).
 */
export function pluginVersionOf(
  document: CrdtDocument,
  plugin: PluginId,
  witness: VersionWitness = ANY_WITNESS,
): number {
  const pattern = new RegExp(`^plugin\\.${plugin}\\.v\\.([1-9][0-9]{0,8})$`);
  const read = believedVersions(
    loroOf(document),
    "meta",
    pattern,
    plugin,
    isStepOf(plugin),
    witness,
  );
  return read.versions.at(-1) ?? 1;
}

/**
 * The steps that lead a plugin from `stored` to `target`, one for each version, or null when one
 * is missing.
 */
function chainFor(
  plugin: PluginId,
  stored: number,
  target: number,
  steps: readonly PluginStep[],
): readonly PluginStep[] | null {
  const chain: PluginStep[] = [];
  for (let version = stored; version < target; version += 1) {
    const step = steps.find((one) => one.plugin === plugin && one.from === version);
    if (step === undefined) return null;
    chain.push(step);
  }
  return chain;
}

/**
 * Runs a plugin's chain as one change, with the new version written last, and puts the board
 * back when a step throws. Answers null when it took, or what the step threw.
 */
function runChain(
  document: CrdtDocument,
  plugin: PluginId,
  chain: readonly PluginStep[],
  target: number,
): { readonly cause: unknown } | null {
  const loro = loroOf(document);
  const root: MigrationRoot = { map: (name) => loro.getMap(name) };
  const mark = document.mark();
  const stored = chain[0]?.from ?? target;
  try {
    for (const step of chain) {
      const view = new DocumentView(root);
      step.migrate(view);
      view.verify();
    }
    // Every version the chain reaches is kept, so a version never goes backward on a merge.
    for (const step of chain) {
      loro.getMap("meta").set(pluginVersionKey(plugin, step.from + 1), true);
    }
  } catch (error) {
    // A step that throws is a plugin that could not migrate: the board goes back as it was and
    // the failure is handed back to be logged, so the plugin is named and nothing crashes.
    document.revertTo(mark, `plugin.${plugin}.reverted`);
    return { cause: error };
  }
  document.commit(`plugin.${plugin}:${stored}->${target}`);
  return null;
}

/**
 * Brings the data of every plugin in `enabled` up to its version, in the table's order. A plugin
 * that is not in `enabled` is left exactly as stored. A plugin whose board holds a newer version
 * than this build knows, or a version that is no number, is left alone and named, and so is one
 * whose chain has a missing step or a step that throws (its cause handed back for the log); the
 * others still run.
 */
export function migratePlugins(
  document: CrdtDocument,
  enabled: ReadonlySet<string>,
  options: PluginMigrationOptions = {},
): PluginMigrationResult {
  const steps = options.steps ?? pluginSteps();
  const migrated: { plugin: PluginId; from: number; to: number }[] = [];
  const left: PluginLeft[] = [];
  for (const manifest of PLUGINS) {
    if (!enabled.has(manifest.id) || pluginOf(manifest.id) === undefined) continue;
    const target = options.targets?.get(manifest.id) ?? pluginVersion(manifest.id);
    const stored = pluginVersionOf(document, manifest.id, options.witness);
    if (stored < target && options.deferred?.has(manifest.id) === true) continue;
    if (stored === target) continue;
    if (stored > target) {
      left.push({ plugin: manifest.id, reason: "newer", stored });
      continue;
    }
    const chain = chainFor(manifest.id, stored, target, steps);
    if (chain === null) {
      left.push({ plugin: manifest.id, reason: "missing", stored });
      continue;
    }
    const failure = runChain(document, manifest.id, chain, target);
    if (failure === null) migrated.push({ plugin: manifest.id, from: stored, to: target });
    else left.push({ plugin: manifest.id, reason: "failed", stored, cause: failure.cause });
  }
  return { migrated, left };
}
