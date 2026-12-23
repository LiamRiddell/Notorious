/**
 * @module
 * Gets the browser ready before a story run. Every story runs in a real browser that Vitest
 * starts through Playwright and waits for, and on a busy machine, or with an earlier run's
 * browser left behind, that wait ran out and the run ended with "No story files ran". Before a
 * run this module finds the headless browsers an earlier run left with no parent (never the
 * person's own Edge, which is not driven through a pipe), ends them, and starts the run's browser
 * once to prove it can start, trying again a few times with a plain word on each failure.
 */
import { fallbackWhenExpected, NotSupportedError } from "../../packages/validation/errors.ts";
import { printError } from "../../tools/printing.ts";
import { launchBrowser } from "./storybookPackages.ts";

/**
 * One process, as the operating system lists it.
 */
export interface ProcessRow {
  readonly id: number;
  readonly parent: number;
  readonly name: string;
  readonly command: string;
}

/**
 * How many times the browser is started before the run gives up.
 */
export const LAUNCH_TRIES = 3;

/**
 * The browsers a run drives, by the name Windows gives their process.
 */
const BROWSER_NAMES: ReadonlySet<string> = new Set([
  "msedge.exe",
  "chrome.exe",
  "chromium.exe",
  "headless_shell.exe",
]);

/**
 * The switch Playwright starts every browser it drives with, and the one a browser's own helper
 * processes carry in place of a window.
 */
const DRIVEN_SWITCH = "--remote-debugging-pipe";
const HELPER_SWITCH = "--type=";

/**
 * How long a helper command (the process listing, ending a process) may take, in milliseconds. On
 * some machines PowerShell never answers, and a run must not wait on it forever.
 */
export const COMMAND_TIMEOUT_MS = 15_000;

/**
 * An error saying the run's browser would not start.
 */
export class BrowserLaunchError extends NotSupportedError {
  /**
   * Names how many tries were made.
   */
  constructor(tries: number) {
    super({
      message: `the browser did not start after ${tries} tries; close other Storybook runs or ` +
        "wait until the machine is less busy, then run the tests again",
    });
    this.name = "BrowserLaunchError";
  }
}

/**
 * The processes in the text `Get-CimInstance Win32_Process` answers as JSON (an object for one
 * process, a list for more). An entry that is not a process, or is cut short, is left out.
 */
export function parseProcessRows(output: string): ProcessRow[] {
  const trimmed = output.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    // An answer cut short is no listing; any other failure is passed on.
    if (error instanceof SyntaxError) return [];
    throw error;
  }
  const rows: ProcessRow[] = [];
  for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
    if (typeof entry !== "object" || entry === null) continue;
    const id: unknown = Reflect.get(entry, "ProcessId");
    const parent: unknown = Reflect.get(entry, "ParentProcessId");
    const name: unknown = Reflect.get(entry, "Name");
    const command: unknown = Reflect.get(entry, "CommandLine");
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(parent)) continue;
    if (typeof id !== "number" || typeof parent !== "number" || typeof name !== "string") continue;
    rows.push({
      id,
      parent,
      name: name.toLowerCase(),
      command: typeof command === "string" ? command : "",
    });
  }
  return rows;
}

/**
 * The ids of the browsers an earlier run left behind: a main browser process Playwright drives
 * through a pipe whose parent is no longer running. A browser whose run is alive, a helper of
 * any browser and the person's own browser are never listed.
 */
export function staleBrowserIds(rows: readonly ProcessRow[]): number[] {
  const running = new Set(rows.map((row) => row.id));
  return rows
    .filter((row) =>
      BROWSER_NAMES.has(row.name) &&
      row.command.includes(DRIVEN_SWITCH) &&
      !row.command.includes(HELPER_SWITCH) &&
      !running.has(row.parent)
    )
    .map((row) => row.id);
}

/**
 * The ids of the browsers this run started: a main browser process Playwright drives through a
 * pipe that sits under `root` (this process) in the tree of processes, however many helpers lie
 * between. A helper of a browser, a browser whose parent chain does not reach `root` (the person's
 * own browser, another run's) and any other process are never listed, and a tree that loops is read
 * once.
 */
export function ownBrowserIds(rows: readonly ProcessRow[], root: number): number[] {
  const parentOf = new Map(rows.map((row) => [row.id, row.parent]));
  const underRoot = (id: number): boolean => {
    const seen = new Set<number>();
    for (let at = parentOf.get(id); at !== undefined; at = parentOf.get(at)) {
      if (at === root) return true;
      if (seen.has(at)) return false;
      seen.add(at);
    }
    return false;
  };
  return rows
    .filter((row) =>
      row.id !== root &&
      BROWSER_NAMES.has(row.name) &&
      row.command.includes(DRIVEN_SWITCH) &&
      !row.command.includes(HELPER_SWITCH) &&
      underRoot(row.id)
    )
    .map((row) => row.id);
}

/**
 * Whether `error` is a command that ran out of its time: the timeout signal's own error, or the
 * abort a process spawn answers with.
 */
export function didNotAnswer(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/**
 * Runs a helper command and answers what it wrote, or null when it did not answer in time (it is
 * ended); any other failure is passed on.
 */
async function answerOf(command: string, args: readonly string[]): Promise<string | null> {
  try {
    const output = await new Deno.Command(command, {
      args: [...args],
      signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
    }).output();
    return new TextDecoder().decode(output.stdout);
  } catch (error) {
    if (didNotAnswer(error)) return null;
    throw error;
  }
}

/**
 * Lists the machine's processes, or none where the listing is not Windows' to give or did not
 * answer in time, which is said once so a person knows no cleanup was tried.
 */
async function listProcesses(): Promise<ProcessRow[]> {
  if (Deno.build.os !== "windows") return [];
  const answer = await answerOf("powershell", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "Get-CimInstance Win32_Process | " +
    "Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress",
  ]);
  if (answer === null) {
    printError("The list of processes did not answer in time; no stale browsers were looked for.");
    return [];
  }
  return parseProcessRows(answer);
}

/**
 * Ends every browser an earlier run left behind, and says how many.
 */
export async function clearStaleBrowsers(): Promise<number> {
  const stale = staleBrowserIds(await listProcesses());
  for (const id of stale) {
    await answerOf("taskkill", ["/T", "/F", "/PID", String(id)]);
  }
  return stale.length;
}

/**
 * Ends the browsers this run started, with the helpers of each, and says how many main browsers
 * were ended. A browser the run did not start is never touched (`ownBrowserIds`). Only Windows lists
 * processes here, so elsewhere none are ended.
 */
export async function endOwnBrowsers(root: number = Deno.pid): Promise<number> {
  const own = ownBrowserIds(await listProcesses(), root);
  for (const id of own) {
    await answerOf("taskkill", ["/T", "/F", "/PID", String(id)]);
  }
  return own.length;
}

/**
 * Starts the run's browser once and closes it, proving it can start. Tries again, after clearing
 * stale browsers, up to `tries` times; then refuses with a BrowserLaunchError.
 */
export async function ensureBrowserLaunches(tries = LAUNCH_TRIES): Promise<void> {
  for (let attempt = 1; attempt <= tries; attempt++) {
    const cleared = await clearStaleBrowsers();
    if (cleared > 0) printError(`Ended ${cleared} browser(s) an earlier run left behind.`);
    try {
      const browser = await launchBrowser(true);
      await browser.close();
      return;
    } catch (error) {
      // Playwright's error says a browser would not start; any other failure is passed on. The
      // next try is made after a short wait, and the last one is refused by name below.
      fallbackWhenExpected(error, undefined, Error);
      printError(`The browser did not start (try ${attempt} of ${tries}).`);
      await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
    }
  }
  throw new BrowserLaunchError(tries);
}
