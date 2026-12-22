/**
 * @module
 * What the core is told about its plugins (ADR-0357, ADR-0364): the developer's override, the
 * defaults, and what the app composed it with, the plugin packages' commands and the board worker
 * that plans them. `AppCoreOptions` takes these with the rest.
 */
import type { CommandPlugin } from "@notorious/commands";
import type { WorkerEntries } from "./workerEntries.ts";

/**
 * The core's plugin options.
 */
export interface CorePluginOptions {
  /**
   * The developer's `NOTORIOUS_PLUGINS` value, read by the host, which sets flags that Settings,
   * Labs then shows locked (ADR-0357); left out when the variable is not set.
   */
  readonly plugins?: string;
  /**
   * What a plugin is before the person or the environment says: `public`, the shipped app, has
   * only the core plugins on; `all`, the default for a core made without the shell (tests, tools),
   * has every plugin on (ADR-0357).
   */
  readonly pluginDefaults?: "public" | "all";
  /**
   * The developer switch (ADR-0403): true opens the unreleased plugins, so a development run, the
   * page's development server and a test can turn one on and build it. Left out, every unreleased
   * plugin is held back, whatever the defaults, a choice or `plugins` say. The shell passes it
   * only for a development run that is not the app as built (`apps/desktop/unreleasedSwitch.ts`).
   */
  readonly unreleasedPlugins?: boolean;
  /**
   * The commands of the plugin packages the app composed the core with (ADR-0364): each joins the
   * registry, and so the MCP tool list, while its plugin is on. A core made without them, as most
   * tests and tools make one, has only the commands the shared packages declare.
   */
  readonly pluginCommands?: readonly CommandPlugin[];
  /**
   * The board worker the app composed with the same plugin packages' commands (ADR-0364), so their
   * edits plan on the board. A core made without it starts the collaboration server's own, which
   * plans only the commands the shared packages declare.
   */
  readonly boardWorker?: URL;
}

/**
 * What the app composes the core with (ADR-0364): the plugin packages' commands, the board
 * worker composed with the same commands and the plugins' model parts, and the other
 * board-reading workers composed with the model parts (`workers`, ADR-0368). Its one place is
 * `apps/desktop/coreWorker.ts`.
 */
export interface CoreComposition {
  readonly commands: readonly CommandPlugin[];
  readonly boardWorker?: URL;
  /**
   * The app's entries for the vault I/O, search, export and history workers, each started from
   * its entry in its package module's fence (`workerEntries.ts`). Left out, each starts from its
   * package's module and knows no kind a plugin package owns.
   */
  readonly workers?: WorkerEntries;
}

/**
 * A core composed with no plugin package, as a test makes one.
 */
export const NO_COMPOSITION: CoreComposition = Object.freeze({ commands: Object.freeze([]) });
