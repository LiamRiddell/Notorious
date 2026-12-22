/**
 * @module
 * What each plugin package declares of itself (ADR-0406 §4 and §5, #1717): its release version
 * (its package's own `deno.json` version), its data version, the block kinds and content types it
 * owns, the commands it owns by name and by prefix, and the versions its migration steps start
 * from. The declaration rides in the package's model entry and joins this table when the app
 * composes a process (`joinModelParts`), so the core's table keeps only what is read before
 * composition: id, Labs group, default, availability, `codePackage` and `dependsOn`.
 *
 * Joining checks each declaration whole and refuses it by name: a plugin the table does not name or
 * that has no package, a release that is no version or is older than the one this device last ran
 * (a downgrade), a kind or a type another plugin or the core claims, a command or prefix another
 * plugin owns or one outside the `board.`, `vault.` and `app.` surfaces, and a step from a version
 * the plugin's data never reaches. Nothing loads a plugin by name: every plugin is composed into
 * every process of one build (ADR-0364), so there is no `requires` check and no loader.
 *
 * ```mermaid
 * flowchart LR
 *   ENTRY["A package's model entry"] --> JOIN["joinPluginDeclaration: checked whole"]
 *   JOIN -->|"refused"| NAMED["Named; the plugin's kinds stay ones this process does not know"]
 *   JOIN -->|"joined"| LOOKUPS["pluginOfKind, pluginOfCommand, pluginVersion, pluginRelease"]
 * ```
 */
import { PLUGIN_IDS, type PluginId, pluginOf } from "./pluginTable.ts";

/**
 * The commands a plugin owns, by exact name and by the name's start. A prefix ends in a dot, so
 * `board.table.` owns `board.table.add` and not `board.tables.x`.
 */
export interface PluginCommands {
  readonly names: readonly string[];
  readonly prefixes: readonly string[];
}

/**
 * What a plugin package declares of itself in its model entry.
 */
export interface PluginDeclaration {
  readonly plugin: string;
  /**
   * The package's own release version, its `deno.json` `version` (`0.15.0`).
   */
  readonly release: string;
  /**
   * The version of the data the plugin writes, a whole number from 1.
   */
  readonly version: number;
  readonly blockKinds: readonly string[];
  readonly contentTypes: readonly string[];
  readonly commands: PluginCommands;
  /**
   * The data versions the plugin's migration steps start from, each below `version`.
   */
  readonly steps: readonly number[];
}

/**
 * What this device last ran of a plugin, kept in app state, for the downgrade check.
 */
export interface LastRan {
  readonly release: string;
  readonly version: number;
}

/**
 * The surfaces a command's first word may name (ADR-0406 §6).
 */
export const COMMAND_SURFACES = ["board.", "vault.", "app."] as const;

/**
 * The most kinds, types, names, prefixes and steps one declaration may hold.
 */
export const MAX_DECLARED = 64;

/**
 * The form of a release version: three whole numbers.
 */
const RELEASE = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;

/**
 * The form of a kind's and a type's name.
 */
const NAME = /^[a-z][A-Za-z0-9]{0,31}$/;

/**
 * The form of a command's name or prefix: lowercase words joined by dots.
 */
const COMMAND = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*\.?$/;

/**
 * The kinds the core plugins own, which no package declares: notes and links are the core.
 */
const CORE_KINDS: ReadonlyMap<string, PluginId> = new Map([
  ["note", "notes"],
  ["textBlock", "notes"],
  ["linkCard", "links"],
  ["boardLink", "links"],
]);

const JOINED = new Map<PluginId, PluginDeclaration>();
const BY_KIND = new Map<string, PluginId>(CORE_KINDS);
const BY_TYPE = new Map<string, PluginId>();
const BY_NAME = new Map<string, PluginId>();
const PREFIXES: (readonly [string, PluginId])[] = [];

/**
 * Builds a plugin's commands, frozen.
 */
export function pluginCommands(
  names: readonly string[],
  prefixes: readonly string[] = [],
): PluginCommands {
  return Object.freeze({
    names: Object.freeze([...names]),
    prefixes: Object.freeze([...prefixes]),
  });
}

/**
 * A release as three numbers, or null for no version.
 */
export function releaseParts(release: unknown): readonly [number, number, number] | null {
  if (typeof release !== "string") return null;
  const found = RELEASE.exec(release);
  return found === null ? null : [Number(found[1]), Number(found[2]), Number(found[3])];
}

/**
 * Whether release `left` comes before `right`; false when either is no version.
 */
export function releaseBefore(left: string, right: string): boolean {
  const one = releaseParts(left);
  const two = releaseParts(right);
  if (one === null || two === null) return false;
  for (let index = 0; index < 3; index += 1) {
    if (one[index] !== two[index]) return (one[index] ?? 0) < (two[index] ?? 0);
  }
  return false;
}

/**
 * Whether `list` is an array of at most `MAX_DECLARED` strings each matching `pattern`.
 */
function wordsOf(list: unknown, pattern: RegExp): list is readonly string[] {
  return Array.isArray(list) && list.length <= MAX_DECLARED &&
    list.every((word) => typeof word === "string" && word.length <= 64 && pattern.test(word));
}

/**
 * The plugin that owns command `name` by an exact name or a prefix among the joined, other than
 * `except`, or undefined.
 */
function ownerOfName(name: string, except: PluginId): PluginId | undefined {
  const exact = BY_NAME.get(name);
  if (exact !== undefined && exact !== except) return exact;
  return PREFIXES.find(([prefix, owner]) => owner !== except && name.startsWith(prefix))?.[1];
}

/**
 * Why `declaration`'s commands are refused, or null.
 */
function commandProblem(id: PluginId, commands: PluginCommands): string | null {
  if (typeof commands !== "object" || commands === null) return "declares no commands";
  if (!wordsOf(commands.names, COMMAND) || !wordsOf(commands.prefixes, COMMAND)) {
    return "declares a command of no form";
  }
  for (const word of [...commands.names, ...commands.prefixes]) {
    // A prefix claims a part of a surface; a single name outside one (the Solve plugin's Help
    // guide, `solve.help.open`) is the plugin's alone and claims nothing more.
    const named = commands.names.includes(word);
    if (!named && !COMMAND_SURFACES.some((surface) => word.startsWith(surface))) {
      return `owns ${word}, which starts with no surface (board., vault. or app.)`;
    }
    const owner = ownerOfName(word, id);
    if (owner !== undefined) return `owns ${word}, which the ${owner} plugin owns`;
  }
  for (const prefix of commands.prefixes) {
    if (!prefix.endsWith(".")) return `owns the prefix ${prefix}, which ends in no dot`;
    const inside = [...BY_NAME].find(([name, owner]) => owner !== id && name.startsWith(prefix));
    const under = PREFIXES.find(([other, owner]) => owner !== id && other.startsWith(prefix));
    const owner = inside?.[1] ?? under?.[1];
    if (owner !== undefined) {
      return `owns the prefix ${prefix}, under which the ${owner} plugin owns`;
    }
  }
  return null;
}

/**
 * Why the kinds, types and steps of `declaration` are refused, or null.
 */
function ownershipProblem(id: PluginId, declaration: PluginDeclaration): string | null {
  if (!wordsOf(declaration.blockKinds, NAME)) return "declares a kind of no form";
  if (!wordsOf(declaration.contentTypes, NAME)) return "declares a content type of no form";
  for (const kind of declaration.blockKinds) {
    const owner = BY_KIND.get(kind);
    if (owner !== undefined && owner !== id) return `claims the kind ${kind}, which ${owner} owns`;
  }
  for (const type of declaration.contentTypes) {
    const owner = BY_TYPE.get(type);
    if (owner !== undefined && owner !== id) return `claims the type ${type}, which ${owner} owns`;
  }
  const steps: unknown = declaration.steps;
  if (!Array.isArray(steps) || steps.length > MAX_DECLARED) return "declares no list of steps";
  for (const from of steps) {
    if (!Number.isSafeInteger(from) || from < 1 || from >= declaration.version) {
      return `has a step from version ${String(from).slice(0, 12)}, which its data never reaches`;
    }
  }
  return new Set(steps).size === steps.length ? null : "has two steps from one version";
}

/**
 * Why `declaration` may not join, or null when it may. `lastRan` is what this device last ran of
 * the plugin, when app state knows it: an older release or data version is a downgrade.
 */
export function declarationProblem(
  declaration: PluginDeclaration,
  lastRan: LastRan | null = null,
): string | null {
  if (typeof declaration !== "object" || declaration === null) return "is no declaration";
  const manifest = pluginOf(declaration.plugin);
  if (manifest === undefined) return "names no plugin";
  if (manifest.codePackage === null) return "is of a plugin with no package of its own";
  if (releaseParts(declaration.release) === null) return "declares a release of no form";
  const version = declaration.version;
  if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
    return "declares a data version of no form";
  }
  if (lastRan !== null && releaseBefore(declaration.release, lastRan.release)) {
    return `is release ${declaration.release}, older than the ${
      lastRan.release.slice(0, 20)
    } this device ran`;
  }
  if (lastRan !== null && version < lastRan.version) {
    return `writes data version ${version}, older than the ${lastRan.version} this device ran`;
  }
  const owned = ownershipProblem(manifest.id, declaration) ??
    commandProblem(manifest.id, declaration.commands);
  if (owned !== null) return owned;
  // Checked last, so what a second declaration claims is still named first.
  const held = JOINED.get(manifest.id);
  return held !== undefined && held !== declaration
    ? "is a second declaration of its plugin"
    : null;
}

/**
 * Joins a declaration `declarationProblem` accepted; the same declaration again joins nothing.
 */
export function joinPluginDeclaration(declaration: PluginDeclaration): void {
  const manifest = pluginOf(declaration.plugin);
  if (manifest === undefined || JOINED.has(manifest.id)) return;
  const frozen: PluginDeclaration = Object.freeze({
    ...declaration,
    blockKinds: Object.freeze([...declaration.blockKinds]),
    contentTypes: Object.freeze([...declaration.contentTypes]),
    commands: pluginCommands(declaration.commands.names, declaration.commands.prefixes),
    steps: Object.freeze([...declaration.steps]),
  });
  JOINED.set(manifest.id, declaration);
  for (const kind of frozen.blockKinds) BY_KIND.set(kind, manifest.id);
  for (const type of frozen.contentTypes) BY_TYPE.set(type, manifest.id);
  for (const name of frozen.commands.names) BY_NAME.set(name, manifest.id);
  for (const prefix of frozen.commands.prefixes) PREFIXES.push([prefix, manifest.id]);
}

/**
 * The declaration a plugin's package joined in this process, or undefined: for a core plugin, a
 * plugin whose package this process was not composed with, and anything that is no plugin's id.
 */
export function declarationOf(id: unknown): PluginDeclaration | undefined {
  const manifest = pluginOf(id);
  return manifest === undefined ? undefined : JOINED.get(manifest.id);
}

/**
 * The data version of a plugin as this process runs it: its joined declaration's, or 1 for a core
 * plugin and a plugin this process was not composed with.
 */
export function pluginVersion(id: unknown): number {
  return declarationOf(id)?.version ?? 1;
}

/**
 * The data version this build runs of every plugin whose package declared one, by plugin id: what
 * this device's ledger record reports it runs, so the floors it raises count (ADR-0408 §1). A
 * plugin no package declared in this process is left out.
 */
export function installedDataVersions(): Readonly<Record<string, number>> {
  const versions: Record<string, number> = {};
  for (const id of PLUGIN_IDS) {
    const declared = declarationOf(id);
    if (declared !== undefined) versions[id] = declared.version;
  }
  return Object.freeze(versions);
}

/**
 * The release a plugin's package declared, or null when none joined.
 */
export function pluginRelease(id: unknown): string | null {
  return declarationOf(id)?.release ?? null;
}

/**
 * The block kinds a plugin owns in this process: the core's for notes and links, the joined
 * declaration's for every other plugin.
 */
export function kindsOf(id: unknown): readonly string[] {
  const manifest = pluginOf(id);
  if (manifest === undefined) return [];
  if (manifest.core) {
    return [...CORE_KINDS].filter(([, owner]) => owner === manifest.id).map(([kind]) => kind);
  }
  return JOINED.get(manifest.id)?.blockKinds ?? [];
}

/**
 * The commands a plugin owns in this process, none when its declaration has not joined.
 */
export function commandsOf(id: unknown): PluginCommands {
  return declarationOf(id)?.commands ?? NO_COMMANDS;
}

const NO_COMMANDS = pluginCommands([]);

/**
 * The plugin that owns a block kind, or undefined for a kind no plugin owns (a basic), a kind of a
 * package this process was not composed with, and anything that is no kind's name.
 */
export function pluginOfKind(kind: unknown): PluginId | undefined {
  return typeof kind === "string" ? BY_KIND.get(kind) : undefined;
}

/**
 * The plugin that owns a content type, or undefined.
 */
export function pluginOfContentType(type: unknown): PluginId | undefined {
  return typeof type === "string" ? BY_TYPE.get(type) : undefined;
}

/**
 * The plugin that owns a command, by its exact name first and then by its name's start, or
 * undefined for a command of the core and for anything that is no command's name.
 */
export function pluginOfCommand(name: unknown): PluginId | undefined {
  if (typeof name !== "string") return undefined;
  const exact = BY_NAME.get(name);
  if (exact !== undefined) return exact;
  return PREFIXES.find(([prefix]) => name.startsWith(prefix))?.[1];
}
