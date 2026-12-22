/**
 * @module
 * Windows starts Notorious again after it crashes or stops responding (#1276, ADR-0325). The app
 * as built registers with the Restart Manager (`@notorious/shell`'s `registerRestart`) with the
 * argument `--restarted`, and unregisters on a clean quit. A start with that argument tells the
 * core, which shows the next-start notice "Notorious closed unexpectedly and restarted. Your
 * work was saved." and records the end in the crash log. Every start reopens the vault and board
 * the person was on, so a restart does too.
 *
 * A restart loop is refused: a restart within two minutes of the one before starts as usual and
 * shows the notice, but asks Windows for nothing until it has run two minutes, so Windows can
 * never start Notorious a third time inside two minutes. The time of the last restart is a small
 * file in the app data folder, written and read synchronously at start.
 *
 * ```mermaid
 * flowchart TD
 *   START["A start"] --> ARG{"--restarted?"}
 *   ARG -->|"no"| NOW["register now"]
 *   ARG -->|"yes"| LAST{"a restart in the two minutes before?"}
 *   LAST -->|"no"| NOW
 *   LAST -->|"yes: a loop"| LATER["register after two minutes"]
 *   NOW --> RUN["runs; Windows restarts it after a crash or a hang"]
 *   LATER --> RUN
 *   RUN -->|"Quit"| OFF["unregister"]
 * ```
 */
import { basename, join } from "@std/path";
import { failFastForRestart, registerRestart, unregisterRestart } from "@notorious/shell";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";

/**
 * The argument Windows starts Notorious with after a crash or a hang.
 */
export const RESTARTED_ARGUMENT = "--restarted";

/**
 * The file in the app data folder holding when Windows last started Notorious again.
 */
export const RESTART_FILE = "restarted-at";

/**
 * Two restarts closer than this are a loop.
 */
export const RESTART_LOOP_MS = 120_000;

/**
 * The most arguments looked at for `--restarted`; a command line that long is not Windows'.
 */
const MAX_ARGUMENTS = 32;

/**
 * The longest time the restart file is read for: an ISO time is 24 characters.
 */
const MAX_TIME_LENGTH = 40;

/**
 * How this start began: whether Windows started it again, and whether that restart came within
 * two minutes of the one before.
 */
export interface RestartStart {
  readonly restarted: boolean;
  readonly loop: boolean;
}

/**
 * A start the person made.
 */
export const NOT_RESTARTED: RestartStart = Object.freeze({ restarted: false, loop: false });

/**
 * Whether the command line says Windows started this copy again: `--restarted` exactly, among
 * the first arguments. A look-alike (a long dash for the two hyphens, `--Restarted`) is not it.
 */
export function startedByWindows(args: readonly string[]): boolean {
  return args.slice(0, MAX_ARGUMENTS).includes(RESTARTED_ARGUMENT);
}

/**
 * Whether a restart at `now` follows the last one, at `previous`, inside two minutes. A clock set
 * back counts the gap either way, so a time just ahead still reads as close; a time that is not
 * a number is no restart.
 */
export function restartLoop(previous: number, now: number): boolean {
  if (!Number.isFinite(previous) || !Number.isFinite(now)) return false;
  return Math.abs(now - previous) < RESTART_LOOP_MS;
}

/**
 * When Windows last started Notorious again, from the restart file, or NaN when there is none or
 * it does not read as a time.
 */
function lastRestart(folder: string): number {
  try {
    const text = Deno.readTextFileSync(join(folder, RESTART_FILE));
    return text.length > MAX_TIME_LENGTH ? Number.NaN : Date.parse(text);
  } catch (error) {
    // No file: no restart before this one is known. One that cannot be read is logged, and no
    // restart before this one is known either.
    return loggedFallback(error, Number.NaN, "shell", Deno.errors.NotFound);
  }
}

/**
 * Reads how this start began. A start with `--restarted` compares itself with the last restart
 * and then writes its own time in its place; any other start leaves the file as it is, so a
 * restart after it still compares with the restart before. A folder that cannot be written loses
 * only the comparison next time. Never throws.
 */
export function takeRestart(
  folder: string,
  args: readonly string[],
  now: Date = new Date(),
): RestartStart {
  if (!startedByWindows(args)) return NOT_RESTARTED;
  const loop = restartLoop(lastRestart(folder), now.getTime());
  try {
    Deno.writeTextFileSync(join(folder, RESTART_FILE), now.toISOString());
  } catch (unwritable) {
    // The next restart cannot tell it follows this one; Windows' own 60 seconds still apply.
    // Why the time could not be written is logged.
    logError(UnexpectedError.from(unwritable, "shell"));
  }
  return { restarted: true, loop };
}

/**
 * What the run is, for whether it may register: only the app as built on Windows does. A
 * development run is ended by hot reloading at any moment, a measuring run exits by design, and
 * under `deno` itself Windows would start `deno --restarted`, which is not Notorious: the
 * executable must be a program of its own (`notorious.exe`).
 */
export interface RestartRun {
  readonly os: string;
  readonly development: boolean;
  readonly measuring: boolean;
  /**
   * The running executable's path, or null when it cannot be read.
   */
  readonly executable: string | null;
}

/**
 * Whether this run registers with the Restart Manager.
 */
export function registersRestart(run: RestartRun): boolean {
  if (run.os !== "windows" || run.development || run.measuring || run.executable === null) {
    return false;
  }
  const name = basename(run.executable.replaceAll("\\", "/")).toLowerCase();
  return name.length > ".exe".length && name.endsWith(".exe") && name !== "deno.exe";
}

/**
 * What registering reaches; the tests give their own.
 */
export interface RestartRegistrar {
  readonly register: (commandLine: string) => boolean;
  readonly unregister: () => boolean;
  /**
   * Ends the process as a crash Windows restarts (ADR-0451); answers false when it could not.
   */
  readonly failFast?: () => boolean;
}

/**
 * How long a process must have run before Windows starts it again after a crash (Windows' own
 * rule for `RegisterApplicationRestart`).
 */
export const WINDOWS_RESTART_AFTER_MS = 60_000;

/**
 * The timer a loop waits on, answering a function that cancels it; the tests give their own
 * clock.
 */
export type RestartTimer = (run: () => void, ms: number) => () => void;

/**
 * The Restart Manager itself.
 */
const WINDOWS_REGISTRAR: RestartRegistrar = {
  register: (commandLine) => registerRestart(commandLine),
  unregister: () => unregisterRestart(),
  failFast: () => failFastForRestart(),
};

/**
 * The runtime's timers, the wait never keeping the process alive.
 */
const RUNTIME_TIMER: RestartTimer = (run, ms) => {
  const id = setTimeout(run, ms);
  Deno.unrefTimer(id);
  return () => clearTimeout(id);
};

/**
 * This process's registration with the Restart Manager: made at start, or two minutes later
 * after a loop, and taken back on a clean quit.
 */
export class RestartRegistration {
  readonly #registrar: RestartRegistrar;
  readonly #wait: RestartTimer;
  #cancel: (() => void) | null = null;
  #registered = false;
  #stopped = false;

  constructor(
    registrar: RestartRegistrar = WINDOWS_REGISTRAR,
    wait: RestartTimer = RUNTIME_TIMER,
  ) {
    this.#registrar = registrar;
    this.#wait = wait;
  }

  /**
   * Whether Windows will start this process again after a crash or a hang.
   */
  get registered(): boolean {
    return this.#registered;
  }

  /**
   * Registers now, or after a loop once two minutes have passed. A second start, or a start
   * after `stop`, does nothing.
   */
  start(start: RestartStart): void {
    if (this.#stopped || this.#registered || this.#cancel !== null) return;
    if (!start.loop) return this.#register();
    this.#cancel = this.#wait(() => {
      this.#cancel = null;
      this.#register();
    }, RESTART_LOOP_MS);
  }

  /**
   * A clean quit: the wait ends, and a registration is taken back.
   */
  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = null;
    if (this.#registered) this.#registrar.unregister();
    this.#registered = false;
  }

  /**
   * Restarts the app when the app holds work it cannot stop (ADR-0451): ends the process as a
   * crash, which Windows answers by starting it again with `--restarted`, so the next start says
   * Notorious closed unexpectedly and restarted, and that the work was saved. Only a registered
   * process that has run `WINDOWS_RESTART_AFTER_MS` is restarted by Windows, so any other answers
   * false at once, having done nothing, and the caller tells the person instead.
   */
  restartApp(uptimeMs: number = performance.now()): boolean {
    if (!this.#registered || this.#stopped || uptimeMs < WINDOWS_RESTART_AFTER_MS) return false;
    return this.#registrar.failFast?.() ?? false;
  }

  #register(): void {
    if (this.#stopped) return;
    this.#registered = this.#registrar.register(RESTARTED_ARGUMENT);
  }
}
