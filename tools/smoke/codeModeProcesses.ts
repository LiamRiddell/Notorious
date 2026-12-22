/**
 * @module
 * Lists the processes of the machine for the Code Mode smoke run (#2476), to see Code Mode's
 * child process come and go. Two sources, chosen once at the start of a run:
 *
 * - `cim`: PowerShell's `Get-CimInstance Win32_Process`, which gives each process its parent and
 *   its command line, so the child is named exactly (`--notorious-code-mode-child` on its command
 *   line, started by the app).
 * - `tasklist`: the operating system's own task list, which gives only the image name and the
 *   process id. The child is then a process of the app's image that was not running before the
 *   app started. This is the fallback for a machine whose PowerShell does not start in time,
 *   which a busy shared machine can be.
 *
 * Every program is started with a time limit and ended when it passes it, so a listing that hangs
 * stops the run with a `TimeoutError` instead of holding it. The run ends only processes it saw
 * started under the app it started, by process id, with `taskkill`.
 */
import { IOError, isNotoriousError, TimeoutError } from "@notorious/validation/errors";
import { type ProcessRow, readProcessRows, readTasklist } from "./codeModeProtocol.ts";

/**
 * Where a listing comes from.
 */
export type ListSource = "cim" | "tasklist";

/**
 * How long one listing may take.
 */
export const LIST_TIMEOUT_MS = 20_000;

/**
 * The PowerShell program that lists every process as compact JSON.
 */
const CIM_PROGRAM = "Get-CimInstance Win32_Process | " +
  "Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress";

/**
 * Runs `program` with `args`, answers what it wrote to standard output, and ends it when it has
 * not finished in `timeoutMs`. Throws a `TimeoutError` then, and an `IOError` when it exits with
 * a failure.
 */
async function output(program: string, args: string[], timeoutMs: number): Promise<string> {
  const child = new Deno.Command(program, {
    args,
    stdin: "null",
    stdout: "piped",
    stderr: "null",
  }).spawn();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    endQuietly(child);
  }, timeoutMs);
  try {
    const finished = await child.output();
    if (timedOut) {
      throw new TimeoutError({ message: `${program} did not answer within ${timeoutMs} ms` });
    }
    if (!finished.success) {
      throw new IOError({ message: `${program} ended with code ${finished.code}` });
    }
    return new TextDecoder().decode(finished.stdout);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ends `child` at once; one that has already ended is left as it is.
 */
function endQuietly(child: Deno.ChildProcess): void {
  try {
    child.kill();
  } catch (error) {
    // Deno refuses to kill a process that has already ended, which is the outcome wanted.
    if (!(error instanceof TypeError)) throw error;
  }
}

/**
 * Chooses the source of the run's listings: `cim` when PowerShell lists the processes in time and
 * the listing reads, otherwise `tasklist`. The listing the choice reads is the real one, so a
 * source that is chosen is a source that has worked once.
 */
export async function chooseSource(imageName: string): Promise<ListSource> {
  try {
    await listProcesses("cim", imageName);
    return "cim";
  } catch (error) {
    // A PowerShell that is slow, absent, failing or unreadable is the fallback; the rest is a bug.
    if (isNotoriousError(error) || error instanceof Deno.errors.NotFound) return "tasklist";
    throw error;
  }
}

/**
 * Lists the machine's processes from `source`. The `tasklist` source lists only the processes
 * whose image is `imageName`.
 */
export async function listProcesses(source: ListSource, imageName: string): Promise<ProcessRow[]> {
  if (source === "cim") {
    const json = await output(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", CIM_PROGRAM],
      LIST_TIMEOUT_MS,
    );
    return readProcessRows(json);
  }
  const csv = await output(
    "tasklist",
    ["/FI", `IMAGENAME eq ${imageName}`, "/NH", "/FO", "CSV"],
    LIST_TIMEOUT_MS,
  );
  return readTasklist(csv);
}

/**
 * Ends the processes `ids` by id, and all they started, with `taskkill`. The caller passes only
 * ids it saw started under the app it started.
 */
export async function endProcesses(ids: readonly number[]): Promise<void> {
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id <= 4) continue;
    await output("taskkill", ["/PID", String(id), "/T", "/F"], LIST_TIMEOUT_MS).catch((error) => {
      // A process that ended on its own before the kill is the outcome wanted.
      if (!(error instanceof IOError)) throw error;
    });
  }
}

/**
 * The text of the operating system's table of listening TCP ports (`netstat -ano -p tcp`), for
 * finding who holds the gateway's port (#3108).
 */
export function listeningPorts(): Promise<string> {
  return output("netstat", ["-ano", "-p", "tcp"], LIST_TIMEOUT_MS);
}
