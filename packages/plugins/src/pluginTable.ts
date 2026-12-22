/**
 * @module
 * The first-party plugins: one manifest for each feature a person can switch, in the order
 * Settings, Labs lists them (ADR-0357). A plugin is a module behind an interface we own: a
 * manifest, which is data and lives here, and the code that registers what the manifest names,
 * which lives with the plugin and joins the host through `PluginHost.contribute`.
 *
 * The core plugins are always on and have no switch: the canvas basics (pan, zoom, select, move,
 * resize, delete, undo and redo), notes, links, search, Markdown export, the local vault and the
 * MCP gateway with its agents. Every other released plugin, the public alpha's ship list, is on by
 * default and can be turned off in Labs or by a developer's `NOTORIOUS_PLUGINS`; an unreleased one
 * is off and nothing turns it on (ADR-0424).
 *
 * Only first-party plugins exist. A plugin loaded from outside the app would need its own ADR
 * and its own fence (a worker with no permissions, as the vault's workers are), because it would
 * run code the project did not review; nothing here loads code by name, path or address.
 *
 * A plugin is released or unreleased (ADR-0403). An unreleased plugin's code ships, and the blocks
 * it made stay in the vault byte for byte, but it is held back: Labs does not list it, nothing a
 * person, an agent or a developer's environment value says turns it on, and only the developer
 * switch of a development run opens it, so the agents rebuilding it can work on it.
 *
 * The table keeps only what is read before composition (ADR-0406 §4): id, Labs group, default,
 * availability, `codePackage` and `dependsOn`. A plugin's data version, release, block kinds,
 * content types, commands and steps are its package's, declared in its model entry and joined when
 * the app composes a process (`pluginDeclarations.ts`).
 *
 * This package depends on nothing but `@notorious/validation`.
 */

import { FEATURES } from "./featureTable.ts";

/**
 * Every plugin's id, core plugins first and then the optional ones in Labs' order, each after the plugins it depends on (the host settles a plugin once, in this order). The ids are
 * kept on the device and in the developer's environment value, so an id is never reused.
 */
export const PLUGIN_IDS = [
  "canvas",
  "notes",
  "links",
  "search",
  "markdownExport",
  "vault",
  "agents",
  "stickies",
  "shapes",
  "frames",
  "drawings",
  "images",
  "groups",
  "stamps",
  "tables",
  "diagrams",
  "connectors",
  "subBoards",
  "arranging",
  "layers",
  "tags",
  "templates",
  "presentations",
  "comments",
  "voting",
  "presence",
  "timers",
  "history",
  "solve",
  "aiAgent",
  "sync",
  "encryption",
  "exportExtras",
] as const;

/**
 * A plugin's id.
 */
export type PluginId = typeof PLUGIN_IDS[number];

/**
 * The groups Labs shows the optional plugins under, in order.
 */
export const PLUGIN_GROUPS = [
  "core",
  "blocks",
  "board",
  "together",
  "intelligence",
  "data",
] as const;

/**
 * A group of plugins.
 */
export type PluginGroup = typeof PLUGIN_GROUPS[number];

/**
 * Whether a plugin ships for people to use (`released`) or is held back until its own release
 * (`unreleased`, ADR-0403). Named `availability` so that "release" means the package's version.
 */
export const PLUGIN_AVAILABILITIES = ["released", "unreleased"] as const;

/**
 * A plugin's availability.
 */
export type PluginAvailability = typeof PLUGIN_AVAILABILITIES[number];

/**
 * What the table says about one plugin.
 */
export interface PluginManifest {
  /**
   * The plugin's id.
   */
  readonly id: PluginId;
  /**
   * True for a plugin that is always on: it has no switch, and Labs lists it as part of the app.
   */
  readonly core: boolean;
  /**
   * Whether a build starts with the plugin on, before the person or a developer says otherwise.
   */
  readonly defaultOn: boolean;
  /**
   * The group Labs lists it under.
   */
  readonly group: PluginGroup;
  /**
   * The plugins this one needs on: it is off, whatever its own switch says, while one of them
   * is off. A plugin never reaches into another except through this list.
   */
  readonly dependsOn: readonly PluginId[];
  /**
   * The package that holds the plugin's code (`@notorious/plugin-timers`), or null while its code
   * still lives in the shared packages (ADR-0364). The app composes every plugin that has one, and
   * `tools/boundaries.ts` reads it to know which plugin a package is.
   */
  readonly codePackage: string | null;
  /**
   * Whether the plugin is released. An unreleased plugin is held back (ADR-0403): off whatever a
   * choice, the environment value or a build's defaults say, missing from Labs, and refused by
   * `app.plugin.set`, unless the developer switch of a development run opens it. A core plugin is
   * always released.
   */
  readonly availability: PluginAvailability;
  /**
   * The ids of the features inside the plugin that are held back until their own release
   * (ADR-0421), from the feature table (`featureTable.ts`). The plugin ships without them.
   */
  readonly features: readonly string[];
}

/**
 * What a row of the table leaves to its default: no dependency and no package of its own.
 */
interface Row {
  readonly group: PluginGroup;
  readonly core?: true;
  readonly dependsOn?: readonly PluginId[];
  readonly codePackage?: string;
  /**
   * Set on a plugin held back until its own release (ADR-0403); left out, a plugin is released.
   */
  readonly unreleased?: true;
}

/**
 * The table, keyed by id so a plugin with no row does not compile.
 */
const ROWS = {
  canvas: { group: "core", core: true },
  notes: { group: "core", core: true },
  links: { group: "core", core: true },
  search: { group: "core", core: true },
  markdownExport: { group: "core", core: true },
  vault: { group: "core", core: true },
  agents: { group: "core", core: true },
  stickies: { group: "blocks", codePackage: "@notorious/plugin-stickies" },
  shapes: { group: "blocks", codePackage: "@notorious/plugin-shapes" },
  frames: { group: "blocks", codePackage: "@notorious/plugin-frames" },
  drawings: { group: "blocks", codePackage: "@notorious/plugin-drawings" },
  images: { group: "blocks", codePackage: "@notorious/plugin-images" },
  groups: { group: "blocks", codePackage: "@notorious/plugin-groups" },
  // Held back until its own release, rebuilt to a spec measured against the reference whiteboard
  // (ADR-0403), as the owner chose for the public alpha (releases.md, "The public alpha's
  // contents").
  stamps: { group: "blocks", codePackage: "@notorious/plugin-stamps", unreleased: true },
  tables: { group: "blocks", codePackage: "@notorious/plugin-tables", unreleased: true },
  // Held back for quality (ADR-0549, quality-plan.md section 4): the UI is not good enough yet.
  diagrams: { group: "blocks", codePackage: "@notorious/plugin-diagrams", unreleased: true },
  connectors: { group: "board", codePackage: "@notorious/plugin-connectors" },
  subBoards: {
    group: "board",
    dependsOn: ["links"],
    codePackage: "@notorious/plugin-sub-boards",
  },
  arranging: { group: "board", codePackage: "@notorious/plugin-arranging" },
  layers: { group: "board", codePackage: "@notorious/plugin-layers", unreleased: true },
  tags: { group: "board", codePackage: "@notorious/plugin-tags", unreleased: true },
  templates: { group: "board", codePackage: "@notorious/plugin-templates" },
  presentations: {
    group: "board",
    dependsOn: ["frames"],
    codePackage: "@notorious/plugin-presentations",
  },
  comments: { group: "together", codePackage: "@notorious/plugin-comments" },
  voting: { group: "together", codePackage: "@notorious/plugin-voting", unreleased: true },
  presence: { group: "together", codePackage: "@notorious/plugin-presence" },
  timers: { group: "together", dependsOn: ["presence"], codePackage: "@notorious/plugin-timers" },
  history: { group: "together", codePackage: "@notorious/plugin-history" },
  solve: { group: "intelligence", codePackage: "@notorious/plugin-solve" },
  aiAgent: {
    group: "intelligence",
    dependsOn: ["agents"],
    codePackage: "@notorious/plugin-ai-agent",
  },
  sync: { group: "data", codePackage: "@notorious/plugin-sync", unreleased: true },
  encryption: { group: "data", codePackage: "@notorious/plugin-encryption" },
  exportExtras: { group: "data", codePackage: "@notorious/plugin-export-extras" },
} as const satisfies Record<PluginId, Row>;

/**
 * One row as a manifest.
 */
function manifestOf(id: PluginId): PluginManifest {
  const row: Row = ROWS[id];
  const core = row.core === true;
  return Object.freeze({
    id,
    core,
    // The public alpha opens with every plugin it ships on and every held one off (ADR-0424).
    defaultOn: core || row.unreleased !== true,
    group: row.group,
    dependsOn: Object.freeze([...(row.dependsOn ?? [])]),
    codePackage: row.codePackage ?? null,
    availability: !core && row.unreleased === true ? "unreleased" : "released",
    features: Object.freeze(
      FEATURES.filter((feature) => feature.plugin === id).map((feature) => feature.id),
    ),
  });
}

/**
 * Every plugin, in Labs' order.
 */
export const PLUGINS: readonly PluginManifest[] = Object.freeze(PLUGIN_IDS.map(manifestOf));

/**
 * The plugins by id, for ids that came from outside: a `Map`, so `__proto__` and `constructor`
 * find nothing.
 */
const BY_ID: ReadonlyMap<string, PluginManifest> = new Map(
  PLUGINS.map((plugin) => [plugin.id, plugin]),
);

/**
 * The plugin an id stands for, or undefined for anything that is no plugin's id.
 */
export function pluginOf(id: unknown): PluginManifest | undefined {
  return typeof id === "string" ? BY_ID.get(id) : undefined;
}

/**
 * Whether a value is a plugin's id.
 */
export function isPluginId(id: unknown): id is PluginId {
  return pluginOf(id) !== undefined;
}

/**
 * The plugin whose code a package holds, by the package's name.
 */
const BY_PACKAGE: ReadonlyMap<string, PluginManifest> = new Map(
  PLUGINS.flatMap((plugin): [string, PluginManifest][] =>
    plugin.codePackage === null ? [] : [[plugin.codePackage, plugin]]
  ),
);

/**
 * The plugin whose code `name` holds (`@notorious/plugin-timers`), or undefined for a package
 * that holds no plugin's code and for anything that is no package's name.
 */
export function pluginOfPackage(name: unknown): PluginManifest | undefined {
  return typeof name === "string" ? BY_PACKAGE.get(name) : undefined;
}

/**
 * Whether a plugin is held back until its own release (ADR-0403): true only for a plugin's id
 * whose manifest says `unreleased`, never for anything that is no plugin's id.
 */
export function isUnreleased(id: unknown): boolean {
  return pluginOf(id)?.availability === "unreleased";
}

/**
 * Every plugin at the state a build starts with: the core plugins on, the rest off.
 */
export function defaultPlugins(): Map<PluginId, boolean> {
  return new Map(PLUGINS.map((plugin): [PluginId, boolean] => [plugin.id, plugin.defaultOn]));
}
