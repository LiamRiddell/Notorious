/**
 * @module
 * The developer switch that opens the unreleased plugins (ADR-0403). A plugin held back until its
 * own release ships its code but stays off, out of Labs and refused by `app.plugin.set`; the agents
 * rebuilding it turn it on in a development run with `NOTORIOUS_UNRELEASED=on`, and then it is
 * switched in Labs or by `NOTORIOUS_PLUGINS` as any other plugin is.
 *
 * The switch is honored only by a development run (`deno task dev`, which sets the page watch
 * variable) whose program is not the app as built. The app as built is `notorious.exe` on Windows
 * and `notorious` elsewhere, the name `tools/desktopApp.ts` builds it under, so whatever its
 * environment holds, a shipped build never opens an unreleased plugin. The core checks the
 * `development` flag again before it takes the switch (`pluginOptionsOf`).
 *
 * ```mermaid
 * flowchart LR
 *   VARIABLE["NOTORIOUS_UNRELEASED=on"] --> DECIDE{"opensUnreleased"}
 *   WATCH["A development run"] --> DECIDE
 *   PROGRAM["The program is not notorious.exe"] --> DECIDE
 *   DECIDE -->|"all three"| CORE["Core: unreleasedPlugins"]
 *   DECIDE -->|"otherwise"| HELD["Unreleased plugins held back"]
 * ```
 */
import { basename } from "@std/path";
import type { CoreStart } from "@notorious/core";

/**
 * The environment variable a developer sets to `on` to open the unreleased plugins.
 */
export const UNRELEASED_VARIABLE = "NOTORIOUS_UNRELEASED";

/**
 * The names of the program the app is built as: `notorious.exe` on Windows, `notorious` on
 * Linux and inside the macOS bundle.
 */
const BUILT_PROGRAMS: ReadonlySet<string> = new Set(["notorious.exe", "notorious"]);

/**
 * What a run is, for whether it may open the unreleased plugins.
 */
export interface UnreleasedRun {
  /**
   * The variable's value, or undefined when it is not set.
   */
  readonly value: string | undefined;
  /**
   * Whether this is a development run: `deno task dev` sets the page watch variable.
   */
  readonly development: boolean;
  /**
   * The running program's path, or null when it cannot be read.
   */
  readonly executable: string | null;
}

/**
 * Whether the program at `executable` is the app as built, by its file's name; a name that differs
 * only in case is the same program on Windows.
 */
export function isBuiltProgram(executable: string): boolean {
  return BUILT_PROGRAMS.has(basename(executable.replaceAll("\\", "/")).toLowerCase());
}

/**
 * A developer's flags as the host hands them to the core: a development run, the
 * `NOTORIOUS_PLUGINS` value and the switch that opens the unreleased plugins, each only when set.
 */
export function developerStart(
  options: Pick<CoreStart, "development" | "plugins" | "unreleasedPlugins">,
): Pick<CoreStart, "development" | "plugins" | "unreleasedPlugins"> {
  return {
    ...(options.development === true ? { development: true } : {}),
    ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
    ...(options.unreleasedPlugins === true ? { unreleasedPlugins: true } : {}),
  };
}

/**
 * Whether the run opens the unreleased plugins: only when the variable is exactly `on`, the run is
 * a development run, and its program can be read and is not the app as built. Every other run,
 * the shipped app first of all, holds them back.
 */
export function opensUnreleased(run: UnreleasedRun): boolean {
  if (run.value !== "on" || !run.development || run.executable === null) return false;
  return !isBuiltProgram(run.executable);
}
