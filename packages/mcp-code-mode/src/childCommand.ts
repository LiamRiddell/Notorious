/**
 * @module
 * The command that starts a Code Mode child process (ADR-0490), and the one program it may start.
 * The loader runs the program it was itself started from, `Deno.execPath()`, and nothing an agent,
 * a file or the page named: the permission to run is granted for that one path, by the core's
 * worker options, never a name and never any program.
 *
 * Two kinds of program answer to that path:
 * - A Deno (`deno`, `deno.exe`): the child is `deno run` of `isolate/processEntry.ts` with
 *   `--no-prompt` and no `--allow-*` flag, so the process holds no permission at all.
 * - The packaged app (`notorious.exe` and its kind): it has no Deno beside it, so the child is the
 *   app started again with `CHILD_MODE_ARGUMENT`, which `apps/desktop/window.ts` hands to
 *   `runCodeModeChild` before it opens anything. That process starts with the app's permissions,
 *   takes them all away on its first line, and reports the states it is left with, which the
 *   loader checks.
 *
 * Both get a V8 heap cap through `DENO_V8_FLAGS`, which a packaged app reads like a Deno does.
 */
import { CHILD_HEAP_MEGABYTES } from "./runTypes.ts";

/**
 * The argument that makes the packaged app run as a Code Mode child, and nothing else.
 */
export const CHILD_MODE_ARGUMENT = "--notorious-code-mode-child";

/**
 * The argument that makes the packaged app run as the semantic checker child (ADR-0626), and
 * nothing else.
 */
export const CHECKER_MODE_ARGUMENT = "--notorious-code-mode-checker";

/**
 * The module a Deno runs as the semantic checker child.
 */
export const CHECKER_MODULE_URL: URL = new URL("./checker/semanticEntry.ts", import.meta.url);

/**
 * The module a Deno runs as the child: the package's own, never one a caller names in production.
 */
export const CHILD_MODULE_URL: URL = new URL("./isolate/processEntry.ts", import.meta.url);

/**
 * What the loader starts: the program, its arguments and the environment it adds.
 */
export interface ChildCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

/**
 * Whether `executable` is a Deno command line (`deno` or `deno.exe`, in any case) rather than the
 * packaged app.
 */
export function isDenoExecutable(executable: string): boolean {
  const name = executable.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  return name === "deno" || name === "deno.exe";
}

/**
 * The variables of the environment a child is given beyond its heap flag, on Windows: the packaged
 * app's runtime needs `SYSTEMROOT` to start (measured: with an empty environment it never says
 * ready), and without `SYSTEMDRIVE` it writes a folder named `%SystemDrive%` of Windows' cache
 * files into the folder it was started in. The core is granted those two to read
 * (apps/desktop/corePermissions.ts); where it may not read one, nothing is added for it. The names
 * are written in capitals, as the runtime reads them.
 */
const SYSTEM_VARIABLES = ["SYSTEMROOT", "SYSTEMDRIVE"] as const;

function systemEnvironment(): Readonly<Record<string, string>> {
  const given: Record<string, string> = {};
  if (Deno.build.os !== "windows") return given;
  for (const name of SYSTEM_VARIABLES) {
    const asked = Deno.permissions.querySync({ name: "env", variable: name });
    const value = asked.state === "granted" ? Deno.env.get(name) : undefined;
    if (value !== undefined) given[name] = value;
  }
  return given;
}

/**
 * The command for a child: `executable` is `Deno.execPath()` unless a test gives its own, and
 * `module` is the child's module for a Deno unless given. `moduleArguments` follow the module
 * for a test's stand-in that is told how to misbehave; the package's own child takes none.
 */
export function childCommand(
  executable: string = Deno.execPath(),
  module: URL = CHILD_MODULE_URL,
  heapMegabytes: number = CHILD_HEAP_MEGABYTES,
  moduleArguments: readonly string[] = [],
): ChildCommand {
  const env = {
    ...systemEnvironment(),
    DENO_V8_FLAGS: `--max-old-space-size=${Math.max(16, Math.floor(heapMegabytes))}`,
  };
  if (isDenoExecutable(executable)) {
    return {
      executable,
      args: ["run", "--quiet", "--no-prompt", "--no-check", module.href, ...moduleArguments],
      env,
    };
  }
  return { executable, args: [CHILD_MODE_ARGUMENT], env };
}

/**
 * The heap cap of the semantic checker child, in megabytes. The script the checker once grew to
 * 4.8 GB on (security review H3, poc 11) is refused at this cap and ends only this process.
 */
export const CHECKER_HEAP_MEGABYTES = 512;

/**
 * The command for the semantic checker child (ADR-0626): the same program, no permission and a V8
 * heap cap. `executable` is `Deno.execPath()` unless a test gives its own.
 */
export function checkerCommand(
  executable: string = Deno.execPath(),
  module: URL = CHECKER_MODULE_URL,
  heapMegabytes: number = CHECKER_HEAP_MEGABYTES,
): ChildCommand {
  const base = childCommand(executable, module, heapMegabytes);
  if (isDenoExecutable(executable)) return base;
  return { ...base, args: [CHECKER_MODE_ARGUMENT] };
}
