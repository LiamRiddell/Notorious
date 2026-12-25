/**
 * @module
 * The page's own plugin host (ADR-0357). The core is the truth, and tells the page which plugins are
 * on in every app snapshot (`plugins`); `applyPagePlugins` makes the page's host say the same, so the
 * page's command registry, which the palette, the shortcut dispatcher and the toolbar read, takes a
 * hidden feature's commands out and puts them back as the person turns it off and on in Labs.
 *
 * Until a snapshot has said otherwise, and for a core too old to send one, every plugin is on: the
 * page never hides what the core did not say to hide. The unreleased plugins the core holds back
 * (ADR-0403) are held back here too, by the snapshot's `unreleased`, so Labs leaves them out and a
 * block of their kind says its feature is not released yet. The features held inside a released
 * plugin (ADR-0421) are held by the snapshot's `features.unreleased` in the same way.
 */
import { useSyncExternalStore } from "react";
import { setMapNodesDrawn } from "@notorious/canvas";
import { PLUGIN_IDS, PluginHost, type PluginId, pluginOf, pluginOfKind } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";

/**
 * The page's host, with every plugin on until a snapshot says which are off. It holds back no
 * unreleased plugin of its own accord: the core decides, and the snapshot says.
 */
export const PAGE_PLUGINS: PluginHost = new PluginHost({
  stored: new Map(PLUGIN_IDS.map((id): [PluginId, boolean] => [id, true])),
  openUnreleased: true,
});

/**
 * Makes the page's host say what the core says. A plugin the view names that the page has no row
 * for is ignored, and one it leaves out stays on; a view that is absent turns every plugin on. The
 * plugins it names as unreleased are held back; a name that is no unreleased plugin's holds
 * nothing back.
 */
export function applyPagePlugins(view: PluginsView | undefined): void {
  PAGE_PLUGINS.replaceHeld(view?.unreleased ?? []);
  // The features held inside released plugins (ADR-0421): their commands leave the page's
  // registry, so their rows, keys and palette rows go with them.
  PAGE_PLUGINS.replaceHeldFeatures(view?.features?.unreleased ?? []);
  // The plugins below the open vault's floor, as the core read them (ADR-0408 §2).
  PAGE_PLUGINS.replaceOutdated(view?.outdated ?? []);
  const next = new Map<PluginId, boolean>();
  for (const id of PLUGIN_IDS) {
    const enabled = view === undefined || pluginOf(id) === undefined
      ? undefined
      : Object.getOwnPropertyDescriptor(view.enabled, id)?.value;
    next.set(id, typeof enabled === "boolean" ? enabled : true);
  }
  PAGE_PLUGINS.replaceStored(next);
  // A held map's nodes draw as ordinary blocks with dots, never as plus circles that do nothing.
  setMapNodesDrawn(PAGE_PLUGINS.isFeatureOn(MIND_MAPS_FEATURE));
}

/**
 * Whether the plugin that owns `kind` is held back as unreleased on this page (ADR-0403), so its
 * block's placeholder says the feature is not released yet and offers no way to turn it on.
 */
export function kindIsUnreleased(kind: unknown): boolean {
  const owner = pluginOfKind(kind);
  return owner !== undefined && PAGE_PLUGINS.isHeld(owner);
}

/**
 * Whether the plugin that owns `kind` runs below the open vault's floor on this page (ADR-0408
 * §2), so its block draws the placeholder that asks for the update and nothing opens its content.
 */
export function kindNeedsUpdate(kind: unknown): boolean {
  return PAGE_PLUGINS.isKindOutdated(kind);
}

/**
 * The presence plugin's reactions (the emoji on blocks, the toolbar's and the menu's React and the
 * floating emoji), held back for the alpha until 0.56.0 (ADR-0421).
 */
export const REACTIONS_FEATURE = "presence.reactions";

/**
 * The connectors plugin's mind maps (adding, growing, moving, collapsing and coloring a map, the
 * Mind map starting point and template, Tab and Enter on a map, the plus circles and Paste as a
 * mind map), held back for quality until a later release (ADR-0549, ADR-0421).
 */
export const MIND_MAPS_FEATURE = "connectors.mindMap";

/**
 * The templates plugin's examples (the Budget, Plan and Brainstorm starting points and the five
 * built-in templates), held back until they have better pictures and care (ADR-0564, ADR-0421).
 */
export const EXAMPLES_FEATURE = "templates.examples";

/**
 * Whether `plugin` is on on this page, so the core has its commands. A plugin's board part lives
 * whether its plugin is on or off, and reads this before it calls the core on its own.
 */
export function pagePluginIsOn(plugin: PluginId): boolean {
  return PAGE_PLUGINS.isEnabled(plugin);
}

/**
 * Whether a feature held back inside a released plugin is on on this page (ADR-0421): its plugin
 * is on and the core's snapshot does not hold it back. A plugin's code reads it to hide what the
 * feature draws. Anything that is no feature's id is off.
 */
export function pageFeatureIsOn(feature: unknown): boolean {
  return PAGE_PLUGINS.isFeatureOn(feature);
}

/**
 * A number that grows each time a plugin is turned on or off on this page, for a component that
 * draws from the plugins to draw again.
 */
export function usePagePluginVersion(): number {
  return useSyncExternalStore(
    (listener) => PAGE_PLUGINS.onChange(() => listener()),
    () => PAGE_PLUGINS.version,
    // Drawn to markup (a test, a story's first paint), the version is what it is now.
    () => PAGE_PLUGINS.version,
  );
}

/**
 * The plugins whose tools are not a block kind's, by the tool's name: the Connect tool is the
 * connectors', and the Comment tool the comments'.
 */
const TOOL_OWNERS: ReadonlyMap<string, PluginId> = new Map([
  ["connect", "connectors"],
  ["comment", "comments"],
]);

/**
 * Whether a tool may be used: a tool of a block kind, or of a feature, whose plugin is off is not,
 * and Select, Hand and every tool no plugin owns always is. Anything that is no tool's name may
 * be, since this answers only for the tools a plugin owns.
 */
export function toolIsOn(tool: unknown): boolean {
  const owner = toolOwner(tool);
  return owner === undefined || PAGE_PLUGINS.isEnabled(owner);
}

/**
 * The plugin that owns a tool: a feature's (Connect, Comment) or its block kind's, a core kind's
 * being a core plugin's, or undefined for Select, Hand and anything that is no tool's name. The
 * guard of the public build reads it to say whose a tool on the rail is (#1546).
 */
export function toolOwner(tool: unknown): PluginId | undefined {
  if (typeof tool !== "string") return undefined;
  return TOOL_OWNERS.get(tool) ?? pluginOfKind(tool);
}
