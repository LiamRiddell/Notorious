/**
 * @module
 * The block kinds a set of plugins hides (#1570, ADR-0357): each kind a plugin owns whose plugin is
 * not in the set, with the plugin's id, so the board worker can refuse an edit of such a block by
 * the plugin's name. A kind no plugin owns is never hidden. The plugin table is the plugins
 * package's; this is where the board worker, which does not read it, learns what it says.
 */
import { BLOCK_KINDS, type BlockKind } from "@notorious/protocol";
import { kindsOf, mustUpdate, pluginOf, pluginOfKind, pluginVersion } from "@notorious/plugins";

/**
 * The kinds hidden while only the plugins in `enabled` are on, each with its plugin's id: every
 * kind whose owning plugin `enabled` leaves out, in the protocol's order of kinds. A core plugin's
 * kind is never hidden, since a core plugin is always on.
 */
export function hiddenKinds(enabled: ReadonlySet<string>): ReadonlyMap<BlockKind, string> {
  const hidden = new Map<BlockKind, string>();
  for (const kind of BLOCK_KINDS) {
    const owner = pluginOfKind(kind);
    if (owner === undefined || enabled.has(owner) || pluginOf(owner)?.core === true) continue;
    hidden.set(kind, owner);
  }
  return hidden;
}

/**
 * The block kinds of every plugin `plugins` names, each with its plugin's id: for the board
 * worker's gate of a plugin that must update first (ADR-0408 §2).
 */
export function kindsOfPlugins(plugins: Iterable<string>): ReadonlyMap<string, string> {
  const kinds = new Map<string, string>();
  for (const plugin of plugins) for (const kind of kindsOf(plugin)) kinds.set(kind, plugin);
  return kinds;
}

/**
 * The plugins this build runs below their vault floor in `floors` (ADR-0408 §1): a device whose
 * installed plugin is below the floor must update before it writes that plugin's content.
 */
export function pluginsBelowFloor(floors: ReadonlyMap<string, number>): readonly string[] {
  return [...floors].filter(([plugin, floor]) => mustUpdate(pluginVersion(plugin), floor))
    .map(([plugin]) => plugin);
}
