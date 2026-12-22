/**
 * @module
 * Windows' Restart Manager (#1276, ADR-0325). Nothing inside a process can recover from that
 * process dying, but Windows can: a process registered with `RegisterApplicationRestart` is
 * started again by Windows Error Reporting after it crashes or stops responding, once it has run
 * for 60 seconds (Windows' own rule), with the command line it registered. The calls are in
 * kernel32.dll, which the build already grants for the folder dialog, so no permission is added.
 * Where there is no Windows, no FFI grant or no answer, nothing is registered and the call says
 * so: a process that cannot register runs on as before.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant App as Notorious
 *   participant Windows as Windows Error Reporting
 *   App->>Windows: RegisterApplicationRestart("--restarted", no patch, no reboot)
 *   Note over App: crashes, or stops responding, after 60 s
 *   Windows->>App: starts Notorious.exe --restarted
 *   App->>Windows: UnregisterApplicationRestart() on a clean quit
 * ```
 */
import { logFailure } from "@notorious/validation/errorReports";
import { DIALOG_LIBRARIES, wideString } from "./win32Dialog.ts";

/**
 * `RESTART_NO_PATCH`: not restarted after an update Windows installs.
 */
export const RESTART_NO_PATCH = 4;

/**
 * `RESTART_NO_REBOOT`: not restarted after Windows itself restarts.
 */
export const RESTART_NO_REBOOT = 8;

/**
 * The flags Notorious registers with: restarted after a crash or a hang only. An update or a
 * restart of Windows is no failure, and its next start is the person's own.
 */
export const RESTART_FLAGS = RESTART_NO_PATCH | RESTART_NO_REBOOT;

/**
 * `RESTART_MAX_CMD_LINE`: the longest command line Windows keeps, in UTF-16 units with its
 * closing zero.
 */
export const MAX_RESTART_COMMAND_LINE = 1_024;

/**
 * What registering asks of Windows; the tests give their own.
 */
export interface RestartApi {
  /**
   * `RegisterApplicationRestart`: answers the HRESULT, 0 when Windows took it.
   */
  readonly register: (commandLine: Uint16Array, flags: number) => number;
  /**
   * `UnregisterApplicationRestart`: answers the HRESULT, 0 when Windows took it.
   */
  readonly unregister: () => number;
  /**
   * `RaiseFailFastException`: ends the process at once as a crash Windows Error Reporting sees,
   * so a registered process is started again (ADR-0451). It does not return on Windows.
   */
  readonly failFast?: () => void;
}

const KERNEL32 = {
  RegisterApplicationRestart: { parameters: ["buffer", "u32"], result: "i32" },
  UnregisterApplicationRestart: { parameters: [], result: "i32" },
  RaiseFailFastException: { parameters: ["pointer", "pointer", "u32"], result: "void" },
} as const;

let library: Deno.DynamicLibrary<typeof KERNEL32> | null | undefined;

/**
 * The Restart Manager's calls on this computer, or null off Windows or without the FFI grant.
 * The library is opened once.
 */
export function loadRestartApi(): RestartApi | null {
  if (Deno.build.os !== "windows" || library === null) return null;
  try {
    library ??= Deno.dlopen(DIALOG_LIBRARIES.kernel32, KERNEL32);
  } catch (error) {
    // No FFI grant: the process runs on without being registered, and that is all it means. A
    // library that did not load is logged, and nothing is registered either way.
    if (!(error instanceof Deno.errors.NotCapable)) logFailure(error, "shell");
    library = null;
    return null;
  }
  const symbols = library.symbols;
  return {
    register: (commandLine, flags) => symbols.RegisterApplicationRestart(commandLine, flags >>> 0),
    unregister: () => symbols.UnregisterApplicationRestart(),
    failFast: () => symbols.RaiseFailFastException(null, null, 0),
  };
}

/**
 * Ends this process as a crash, so Windows starts it again with the command line it registered
 * (ADR-0451): the one way left when the app holds work it cannot stop. Answers false, having done
 * nothing, where there is no Restart Manager or the call failed; it does not return otherwise.
 */
export function failFastForRestart(api: RestartApi | null = loadRestartApi()): boolean {
  if (api === null || api.failFast === undefined) return false;
  try {
    api.failFast();
    return true;
  } catch (error) {
    // A call that throws ended nothing: it is logged, and the caller falls back to telling the
    // person to start the app again.
    logFailure(error, "shell");
    return false;
  }
}

/**
 * Whether `commandLine` can be registered: at most `MAX_RESTART_COMMAND_LINE` units with its
 * closing zero, and no control character (a zero would end it early, a line break would split
 * it) or character Windows reads as quoting it differently.
 */
export function isRestartCommandLine(commandLine: string): boolean {
  if (commandLine.length + 1 > MAX_RESTART_COMMAND_LINE) return false;
  return [...commandLine].every((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f && character !== '"';
  });
}

/**
 * Asks Windows to start this process again with `commandLine` after it crashes or stops
 * responding. Answers true when Windows took it; false for a command line `isRestartCommandLine`
 * refuses, no Restart Manager, or a refusal from Windows. Never throws.
 */
export function registerRestart(
  commandLine: string,
  api: RestartApi | null = loadRestartApi(),
): boolean {
  if (api === null || !isRestartCommandLine(commandLine)) return false;
  try {
    return api.register(wideString(commandLine), RESTART_FLAGS) === 0;
  } catch (error) {
    // A call that throws registered nothing; it is logged, and the process runs on as it would
    // off Windows.
    logFailure(error, "shell");
    return false;
  }
}

/**
 * Tells Windows not to start this process again: a clean quit is no failure. Answers true when
 * Windows took it. Never throws.
 */
export function unregisterRestart(api: RestartApi | null = loadRestartApi()): boolean {
  if (api === null) return false;
  try {
    return api.unregister() === 0;
  } catch (error) {
    // The process is quitting cleanly, which Windows never restarts: the failure is logged and
    // the quit goes on.
    logFailure(error, "shell");
    return false;
  }
}
