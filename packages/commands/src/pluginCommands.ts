/**
 * @module
 * The command that turns a plugin on or off in Settings, Labs (ADR-0357). It is an app command,
 * the person's alone: an agent never changes which plugins the person's app has, and a plugin
 * that is off takes its commands out of every agent's tool list, so this one must stay in the
 * registry whatever the flags say (it is no plugin's command).
 */
import { PLUGINS } from "@notorious/plugins";
import type { AppCommand } from "./registry.ts";
import { object, oneOf } from "./schema.ts";

/**
 * The plugins that have a switch: every one but the core plugins, which are always on.
 */
const SWITCHED = PLUGINS.filter((plugin) => !plugin.core).map((plugin) => plugin.id);

/**
 * What a plugin can be set to: on, off, or back to the build's default.
 */
export const PLUGIN_VALUES = ["on", "off", "default"] as const;

/**
 * The plugin commands.
 */
export const PLUGIN_COMMANDS: readonly AppCommand[] = [
  {
    kind: "app",
    name: "app.plugin.set",
    title: "Turn a plugin on or off",
    description: "Turns one plugin of this device's app on or off, or puts it back to what " +
      "this build starts with (`default`). Settings, Labs lists them. A plugin that is off " +
      "has no commands and no tools, and the blocks it owns that are already on a board stay " +
      "in the vault and show as a placeholder. A plugin a developer's environment value " +
      "(`NOTORIOUS_PLUGINS`) sets cannot be changed here. It applies at once.",
    effect: "write",
    input: object({
      name: oneOf(SWITCHED, "The plugin's id, from Labs"),
      value: oneOf(PLUGIN_VALUES, "`on`, `off`, or `default` for the build's own choice"),
    }),
  },
];
