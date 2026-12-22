/**
 * @module
 * The core's plugin plugins (ADR-0357): this device's choices from Settings, Labs, kept in the app
 * state as one JSON text, and the developer's environment value the host reads and hands over as
 * text, because the core worker has no environment. The plugins are read through the
 * `@notorious/plugins` schemas, so a value that is missing, hostile or from another build reads
 * as the defaults, never as an error and never with a name that is no plugin taking effect. The
 * core's `PluginHost` is the truth: the page is told its snapshot with every app snapshot, and
 * the command registry the core runs, and the tools agents see, are gated by it.
 */
import { absentCommand, type CommandRegistry } from "@notorious/commands";
import type { CommandCall, PluginsView } from "@notorious/protocol";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { ownField } from "@notorious/validation";
import {
  featureOfCommand,
  PluginHost,
  pluginOf,
  PLUGINS,
  type PluginSnapshot,
  readEnvironmentOverrides,
  readStoredOverrides,
  writeStoredOverrides,
} from "@notorious/plugins";
import type { AppState } from "@notorious/vault";
import { logFailure } from "./failureLog.ts";
import type { CorePluginOptions } from "./corePluginOptions.ts";
import { type PluginLeftEntry, PluginsLeft } from "./pluginsLeft.ts";
import { sessionOf } from "./pluginSession.ts";

/**
 * The app state key the device's choices are kept under.
 */
export const PLUGINS_SETTING = "plugins.choices";

/**
 * The app state key that keeps, per plugin, the release and data version this device last ran.
 */
export const PLUGINS_RAN_SETTING = "plugins.ran";

/**
 * What a plugin can be set to from Settings.
 */
const PLUGIN_VALUES = ["on", "off", "default"] as const;

/**
 * What a plugin can be set to from Settings.
 */
export type PluginValue = typeof PLUGIN_VALUES[number];

/**
 * The plugin plugins of one core: the plugins, and where this device's choices are kept.
 */
export class PluginSettings {
  /**
   * The host every part of the core reads; changing one tells their listeners.
   */
  readonly host: PluginHost;
  #state: AppState | null = null;
  /**
   * Whether an encrypted vault is open now, read each time the open vaults change.
   */
  #encryptedOpen: () => boolean = () => false;
  /**
   * The plugins whose data a board left as it was (#1572), for the page's banner.
   */
  readonly #left = new PluginsLeft();
  /**
   * The plugins updated, or downgraded, since this device's last session: their steps wait.
   */
  #deferred: ReadonlySet<string> = new Set();

  /**
   * The core's plugin options, or for short whether it is the public build. `pluginDefaults:
   * "public"` (or `true`) starts every plugin at the manifest's default (the core's on, the rest
   * off); otherwise every plugin starts on, as tests and tools that run a core without the shell
   * expect. `unreleasedPlugins` is the developer switch (ADR-0403): only with it does an
   * unreleased plugin start on or take a choice; without it, which is how the shipped app always
   * starts, every unreleased plugin is held back.
   */
  constructor(options: boolean | Pick<CorePluginOptions, "pluginDefaults" | "unreleasedPlugins">) {
    const publicBuild = typeof options === "boolean"
      ? options
      : options.pluginDefaults === "public";
    this.host = new PluginHost({
      everyPluginOn: !publicBuild,
      openUnreleased: typeof options !== "boolean" && options.unreleasedPlugins === true,
      failed: (_id, error) => void logFailure(error, "core"),
    });
  }

  /**
   * Reads the device's choices from the app state and the developer's environment value, and
   * makes the plugins what they say. Called once as the core starts.
   */
  async load(state: AppState, environment: string | undefined): Promise<void> {
    this.#state = state;
    this.host.replaceEnvironment(readEnvironmentOverrides(environment).overrides);
    const stored = await state.getSetting(PLUGINS_SETTING);
    this.host.replaceStored(readStoredOverrides(stored).overrides);
    const ran = await state.getSetting(PLUGINS_RAN_SETTING);
    const session = sessionOf(ran);
    this.#deferred = session.deferred;
    for (const plugin of session.downgraded) {
      void logFailure(
        new ArgumentError({
          code: "plugin.model-refused",
          message: `The ${plugin} plugin is older than the one this device ran; its steps wait`,
          context: { plugin },
        }),
        "core",
      );
    }
    await state.setSetting(PLUGINS_RAN_SETTING, session.kept);
  }

  /**
   * Sets one plugin and keeps the choice before it counts, so a plugin that is on after a restart is
   * one the person turned on. Refuses a name that is no plugin, a core plugin, a plugin held back
   * as unreleased (`plugin.unreleased`, ADR-0403) and a plugin the environment pins.
   */
  async set(name: string, value: PluginValue): Promise<void> {
    const plugin = pluginOf(name);
    if (plugin === undefined) {
      throw new ArgumentError({ message: "That is not a plugin", context: { argument: "name" } });
    }
    if (plugin.core) {
      throw new ArgumentError({
        message: "That plugin is always on",
        context: { argument: "name" },
      });
    }
    if (this.host.isHeld(plugin.id)) {
      // Calm words for the notice: the feature is coming, and nothing made with it is lost.
      throw new InvalidOperationError({
        code: "plugin.unreleased",
        message: "That feature is coming in a later release. Anything made with it stays on " +
          "your boards.",
        context: { plugin: plugin.id },
      });
    }
    if (this.host.isPinned(plugin.id)) {
      throw new ArgumentError({
        message: "A developer's environment value sets that plugin",
        context: { argument: "name" },
      });
    }
    // Whether an encrypted vault is open is read now, so a vault that began encrypting counts.
    this.refreshRequired();
    if (this.host.isRequired(plugin.id) && value !== "on") {
      throw new ArgumentError({
        message: "Encryption stays on while an encrypted vault is open",
        context: { argument: "value" },
      });
    }
    const next = new Map(this.host.stored);
    if (value === "default") next.delete(plugin.id);
    else next.set(plugin.id, value === "on");
    await this.#state?.setSetting(PLUGINS_SETTING, writeStoredOverrides(next));
    this.host.replaceStored(next);
  }

  /**
   * The plugins as the page is told them, with the plugins whose data a board left as it was
   * when there are any (#1572) and `outdated`, the plugins below the shown vault's floor
   * (ADR-0408 §2), when there are any, and `held`, the documents whose edits wait for an
   * update (#3564), when there are any.
   */
  view(outdated: readonly string[] = [], held: readonly string[] = []): PluginsView {
    const snapshot: PluginSnapshot = this.host.snapshot();
    const left = this.#left.view();
    return {
      ...snapshot,
      ...(left.length === 0 ? {} : { left }),
      ...(outdated.length === 0 ? {} : { outdated: [...outdated] }),
      ...(held.length === 0 ? {} : { held: [...held] }),
    };
  }

  /**
   * Keeps the encryption plugin on while `encryptedOpen` says an encrypted vault is open
   * (ADR-0362): it is turned on as such a vault opens, nothing turns it off meanwhile (a switch,
   * a choice kept on the device, the developer's environment value or an agent's command), and it
   * goes back to its own setting once no encrypted vault is open.
   */
  watchEncryption(encryptedOpen: () => boolean): void {
    this.#encryptedOpen = encryptedOpen;
    this.refreshRequired();
  }

  /**
   * Reads again whether an encrypted vault is open, as the open vaults change.
   */
  refreshRequired(): void {
    this.host.replaceRequired(this.#encryptedOpen() ? ["encryption"] : []);
  }

  /**
   * Refuses a picture, a PDF or the board's SVG export while the export extras plugin is off
   * (ADR-0362, ADR-0513): the board, project and vault exports are core, and only a painted
   * export is that plugin's. A Mermaid diagram's drawing and source are the diagrams plugin's.
   */
  refuseHiddenExport(input: unknown): void {
    const format = ownField(input, "format");
    const painted = format === "png" || format === "jpg" || format === "pdf" ||
      format === "boardsvg";
    if (painted && !this.host.isEnabled("exportExtras")) {
      throw new ArgumentError({
        message: "Picture, PDF and SVG exports need the Export extras plugin, which is off",
        context: { argument: "format" },
      });
    }
  }

  /**
   * The ids of the plugins that are on, in the table's order.
   */
  enabledIds(): string[] {
    return PLUGINS.filter((plugin) => this.host.isEnabled(plugin.id)).map((plugin) => plugin.id);
  }

  /**
   * Tells `boards` the plugins that are on, now and after every change, so the board workers run
   * each plugin's own migrations (#1562), and calls `changed` after every change and whenever a
   * board leaves a plugin's data as it was (#1572).
   */
  follow(boards: PluginFollower, changed: () => void): void {
    // A plugin a board left as it was is told to the page with the next snapshot (#1572).
    boards.onPluginsLeft?.((left) => {
      if (this.#left.add(left)) changed();
    });
    void boards.usePlugins(this.enabledIds(), [...this.#deferred]);
    this.host.onChange(() => {
      changed();
      void boards.usePlugins(this.enabledIds(), [...this.#deferred]);
    });
  }
}

/**
 * What hears the plugins that are on: the board pool.
 */
export interface PluginFollower {
  usePlugins(enabled: readonly string[], deferred?: readonly string[]): Promise<void>;
  /**
   * Tells `listener` the plugins a board left as they were; answers how to stop.
   */
  onPluginsLeft?(listener: (left: readonly PluginLeftEntry[]) => void): () => void;
}

/**
 * The choice a command's text names, or undefined for any other text.
 */
export function pluginValueOf(value: string): PluginValue | undefined {
  return PLUGIN_VALUES.find((known) => known === value);
}

/**
 * Why a run of edit commands must not reach a board, or null when it may: a command that is not
 * registered now (it belongs to a plugin that is off) or an edit that would make or paste a block
 * of a kind whose plugin is off (ADR-0357). The board's own registry knows every command, so the
 * core is where a hidden one is refused, for the person's page as for an agent's batch.
 *
 * A command that is not registered is refused as `missing`, whether no build has it or its plugin
 * is off: the caller cannot run it and no tool lists it, so both read the same, and a batch names
 * a command that does not exist with the same code it always has. A registered command whose
 * input names a hidden kind is refused as `not_allowed`, because the command is there and only
 * that use of it is not (docs/architecture/mcp.md). A command a held feature keeps out (ADR-0421)
 * is `missing` too, and its message says it is held back until a later release.
 */
export function refusedCalls(
  registry: Pick<CommandRegistry, "edit" | "refusal" | "held">,
  calls: readonly CommandCall[],
): CallRefusal | null {
  for (const [at, call] of calls.entries()) {
    if (registry.edit(call.command) === undefined) {
      const why = absentCommand(registry, call.command);
      return { code: "missing", message: `command ${at + 1}: ${why}` };
    }
    const hidden = registry.refusal(call.command, call.input);
    if (hidden !== null) return { code: "not_allowed", message: `command ${at + 1}: ${hidden}` };
  }
  return null;
}

/**
 * The error for a name `runCommand` cannot run as a vault or app command: `feature.unreleased`
 * when a held feature keeps the command out of the registry (ADR-0421), so the person's page or a
 * test that names it is told it is held back, and a not found error for any other name.
 */
export function notAppCommand(
  registry: Pick<CommandRegistry, "held">,
  name: unknown,
): InvalidOperationError | NotFoundError {
  if (registry.held(name) === null) {
    return new NotFoundError({
      message: `${
        typeof name === "string" ? name.slice(0, 64) : "that"
      } is not a vault or app command`,
      context: { what: "command" },
    });
  }
  // Calm words for the notice: the feature is coming, and nothing made with it is lost.
  return new InvalidOperationError({
    code: "feature.unreleased",
    message: "That is coming in a later release. Anything made with it stays on your boards.",
    context: { feature: featureOfCommand(name)?.id ?? "none" },
  });
}
/**
 * Why `refusedCalls` turned a run away: its refusal code and a plain message naming the command.
 */
export interface CallRefusal {
  /**
   * `missing` for a command that is not registered now, `not_allowed` for a hidden kind.
   */
  readonly code: "missing" | "not_allowed";
  /**
   * Which command, counted from one, and why.
   */
  readonly message: string;
}
