/**
 * @module
 * A command registry that follows the plugins (ADR-0357): the core commands are registered once, and
 * each optional plugin's commands are registered when the plugin is turned on and taken out when it
 * is turned off, at run time, so the palette, the keys, the rail's commands and the MCP tool list,
 * which are all read from the registry, change together and a hidden feature has no tool for an agent
 * to see or call. The commands a plugin owns are named in `@notorious/plugins` (`pluginOfCommand`).
 *
 * An edit that would make or paste a block of a kind whose plugin is off is refused by `refusal`,
 * since the kind's commands being gone does not stop `board.block.add` from naming it. Blocks of
 * such a kind already on a board are never touched: nothing here reads or writes the board.
 *
 * A command a feature owns (ADR-0421) is registered only while the feature is on, whether its
 * plugin is a core plugin or an optional one, so a held feature's command has no key, no palette
 * row and no MCP tool; `held` tells a caller that names it that it is held back. A held choice
 * inside a command that stays is refused by its plugin's `refuses` check, which `refusal` runs
 * after the hidden kinds'.
 *
 * ```mermaid
 * flowchart LR
 *   ALL["Every command"] --> FEATURE{"featureOfCommand"}
 *   FEATURE -->|"a feature"| HELD["Registered while the feature is on"]
 *   FEATURE -->|"none"| SPLIT{"pluginOfCommand"}
 *   SPLIT -->|"no owner"| CORE["Registered once"]
 *   SPLIT -->|"a plugin"| OWN["Registered while the plugin is on"]
 *   HOST["PluginHost"] -->|"enable, disable"| OWN
 *   HOST -->|"enable, disable"| HELD
 *   CORE & OWN & HELD --> REGISTRY["Registry"]
 *   REGISTRY -->|"onChange"| LISTS["Tool list, palette, keys"]
 * ```
 */
import {
  featureOfCommand,
  type PluginHost,
  type PluginId,
  pluginOfCommand,
  pluginOfKind,
  type PluginPart,
} from "@notorious/plugins";
import { ownField } from "@notorious/validation";
import { type Command, CommandRegistry } from "./registry.ts";

/**
 * The most blocks of a pasted fragment looked at for a hidden kind: the fragment's own limit.
 */
const MAX_FRAGMENT_BLOCKS = 5_000;

/**
 * The kinds of block an edit's input would make: its own `kind` (an add, a convert), the `kind` of
 * its `block`, and the `kind` of each block of its `fragment` (a paste). Only strings are
 * returned, each read as an own field, so a getter or a prototype name reads as nothing.
 */
function kindsNamed(input: unknown): string[] {
  const kinds: string[] = [];
  const take = (value: unknown) => {
    const kind = ownField(value, "kind");
    if (typeof kind === "string") kinds.push(kind);
  };
  take(input);
  take(ownField(input, "block"));
  const blocks = ownField(ownField(input, "fragment"), "blocks");
  if (Array.isArray(blocks)) blocks.slice(0, MAX_FRAGMENT_BLOCKS).forEach(take);
  return kinds;
}

/**
 * Why an edit must not run: the first kind it names whose plugin is off. Null when it names none.
 */
function hiddenKindRefusal(host: PluginHost, input: unknown): string | null {
  const hidden = kindsNamed(input).find((kind) => !host.isKindEnabled(kind));
  if (hidden === undefined) return null;
  const owner = pluginOfKind(hidden) ?? "a plugin";
  return `blocks of the kind ${JSON.stringify(hidden.slice(0, 40))} need the ${owner} plugin, ` +
    "which is off in this build";
}

/**
 * Why a command or tool name is absent: a held feature keeps it out (ADR-0421). Null otherwise.
 */
function heldCommand(host: PluginHost, name: string): string | null {
  const feature = host.heldFeatureOfCommand(name);
  if (feature === undefined) return null;
  return `${name.slice(0, 64)} is held back until a later release (feature.unreleased); ` +
    "anything it made stays on the board";
}

/**
 * The commands a plugin package hands in (ADR-0364): the plugin, and the commands its code
 * declares. Each must be a command the plugin's manifest owns (`pluginOfCommand`); the registry
 * files a command under the plugin the manifest names, so a command that names another plugin's
 * prefix follows that plugin, and a test of the composition refuses it.
 */
export interface CommandPlugin extends PluginPart {
  readonly commands: readonly Command[];
  /**
   * Why an edit's input must not run while a feature the plugin holds back is off (ADR-0421), in
   * plain words, or null when it may: for a held choice inside a command the plugin keeps (a shape
   * outline past the basic set). Read as the registry's refusal is, for the person's page and an
   * agent's call alike; it never reads or writes the board.
   */
  readonly refuses?: PluginRefusal;
}

/**
 * A plugin's check of an edit's input against what `host` holds back: plain words for why it must
 * not run, or null.
 */
export type PluginRefusal = (host: PluginHost, name: string, input: unknown) => string | null;

/**
 * Splits `commands` into each feature's (ADR-0421), the core's, which no plugin owns, and each
 * plugin's.
 */
function byOwner(commands: readonly Command[]): {
  readonly core: Command[];
  readonly owned: Map<PluginId, Command[]>;
  readonly featured: Map<string, Command[]>;
} {
  const core: Command[] = [];
  const owned = new Map<PluginId, Command[]>();
  const featured = new Map<string, Command[]>();
  for (const command of commands) {
    const feature = featureOfCommand(command.name);
    const owner = pluginOfCommand(command.name);
    if (feature !== undefined) {
      featured.set(feature.id, [...(featured.get(feature.id) ?? []), command]);
    } else if (owner === undefined) core.push(command);
    else owned.set(owner, [...(owned.get(owner) ?? []), command]);
  }
  return { core, owned, featured };
}

/**
 * Registers `commands` in `registry` as `host` says: the ones no plugin owns at once, and each
 * plugin's while it is on, taken out as it is turned off. A plugin on already has its commands at
 * once. A command registered twice is refused by the registry: for a plugin's, the host reports it
 * as the plugin's failure and leaves the plugin off. Answers how to withdraw them all.
 */
function joinCommands(
  host: PluginHost,
  registry: CommandRegistry,
  commands: readonly Command[],
): () => void {
  const { core, owned, featured } = byOwner(commands);
  registry.register(...core);
  const contribution = (own: readonly Command[]) => ({
    enable: () => void registry.register(...own),
    disable: () => void registry.unregister(...own.map((command) => command.name)),
  });
  const withdrawals = [
    ...[...owned].map(([id, own]) => host.contribute(id, contribution(own))),
    ...[...featured].map(([id, own]) => host.contributeFeature(id, contribution(own))),
  ];
  return () => {
    for (const withdraw of withdrawals) withdraw();
    registry.unregister(...core.map((command) => command.name));
  };
}

/**
 * Joins the commands of plugin packages to a registry that follows `host` (ADR-0364), as the
 * page does once its plugins are composed. Answers how to withdraw them.
 */
export function joinPluginCommands(
  host: PluginHost,
  registry: CommandRegistry,
  plugins: readonly CommandPlugin[],
): () => void {
  return joinCommands(host, registry, plugins.flatMap((plugin) => plugin.commands));
}

/**
 * A registry of `commands` that follows `host`: the commands no plugin owns now, and each plugin's
 * as the host turns it on. A plugin on already when this is called has its commands at once.
 */
export function pluginRegistry(
  host: PluginHost,
  commands: readonly Command[],
  refusals: readonly PluginRefusal[] = [],
): CommandRegistry {
  const registry = new CommandRegistry();
  joinCommands(host, registry, commands);
  registry.setRefusal((name, input) => {
    const hidden = hiddenKindRefusal(host, input);
    if (hidden !== null) return hidden;
    for (const refuses of refusals) {
      const refused = refuses(host, name, input);
      if (refused !== null) return refused;
    }
    return null;
  });
  registry.setHeld((name) => heldCommand(host, name));
  registry.setFeatures((id) => host.isFeatureOn(id));
  return registry;
}
