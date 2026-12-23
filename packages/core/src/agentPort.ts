/**
 * @module
 * The port the agent endpoint opens on (#4015, ADR-0684). The endpoint tries its usual port
 * first; when another program holds it, it opens on the port this computer fell back to last time
 * if that is free, else the next free one above the usual, else any free one the system gives.
 * The fallback is kept in the app data folder, so an agent set up on it still finds the endpoint
 * on the next start, and a later start goes back to the usual port as soon as it is free. The
 * endpoint stays on this computer only (`127.0.0.1`), which the core's network grant already
 * covers for every port, so no permission is added.
 *
 * ```mermaid
 * flowchart TD
 *   START["Start"] --> USUAL{"Usual port free?"}
 *   USUAL -->|"yes"| OPEN["Open on it; the fallback kept stays kept"]
 *   USUAL -->|"no"| LAST{"The last fallback free?"}
 *   LAST -->|"yes"| MOVED["Open on it"]
 *   LAST -->|"no"| NEXT{"A free port in the next 64?"}
 *   NEXT -->|"yes"| KEEP["Open on it, and keep it"]
 *   NEXT -->|"no"| ANY["Open on any free port, and keep it"]
 * ```
 */
import { checkJson, number, object } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * The file in the app data folder that holds the port the endpoint fell back to.
 */
export const AGENT_PORT_FILE = "agentPort.json";

/**
 * How many ports above the usual one the search for a free port tries before it asks the system
 * for any free one.
 */
export const FALLBACK_SPAN = 64;

/**
 * The most bytes the port file may hold: it holds one number, so a larger file is not ours.
 */
const MAX_PORT_FILE_BYTES = 256;

/**
 * The shape of the port file.
 */
const PORT_FILE = object({ port: number({ min: 1, max: 65_535, whole: true }) });

/**
 * The failures that mean a port cannot be listened on, so the next is tried: held by another
 * program, not an address this computer has, or one the system keeps back (Windows reserves
 * ranges, and answers access denied).
 */
const PORT_UNAVAILABLE = [
  Deno.errors.AddrInUse,
  Deno.errors.AddrNotAvailable,
  Deno.errors.PermissionDenied,
] as const;

/**
 * The port the last fallback chose, read from `file`, or null when there is none: no file, a file
 * that is too large or not what this writes, a port outside 1 to 65,535, or the usual port itself,
 * which is never a fallback. A file that cannot be read is logged and read as none.
 */
export async function readFallbackPort(file: string, usual: number): Promise<number | null> {
  let text: string;
  try {
    const information = await Deno.stat(file);
    if (!information.isFile || information.size > MAX_PORT_FILE_BYTES) return null;
    text = await Deno.readTextFile(file);
  } catch (error) {
    // No file yet is the ordinary case; any other failure is logged, and the next start looks again.
    if (!(error instanceof Deno.errors.NotFound)) logFailure(error, "core");
    return null;
  }
  const read = checkJson(PORT_FILE, text, AGENT_PORT_FILE);
  return read.ok && read.value.port !== usual ? read.value.port : null;
}

/**
 * Keeps `port` in `file` as the port the endpoint fell back to: written beside it first and
 * moved over it, so a quit or a full disk mid-write leaves the last good port. A write that fails
 * is logged and the endpoint carries on, since the address in use is shown from the endpoint
 * itself and only the next start's choice of the same port is lost.
 */
export async function rememberFallbackPort(file: string, port: number): Promise<void> {
  const beside = `${file}.writing`;
  try {
    await Deno.writeTextFile(beside, `${JSON.stringify({ port })}\n`);
    await Deno.rename(beside, file);
  } catch (error) {
    logFailure(error, "core");
  }
}

/**
 * The ports to try, in order: `usual`, then `remembered` when there is one, then the
 * `FALLBACK_SPAN` ports above `usual`, then 0, which asks the system for any free port. A usual
 * port of 0 is already that ask and has no fallback. Ports above 65,535 are left out and no port
 * is tried twice.
 */
export function portCandidates(usual: number, remembered: number | null): number[] {
  if (usual === 0) return [0];
  const tried = new Set<number>([usual]);
  if (remembered !== null && remembered > 0 && remembered <= 65_535) tried.add(remembered);
  for (let step = 1; step <= FALLBACK_SPAN; step++) {
    if (usual + step <= 65_535) tried.add(usual + step);
  }
  return [...tried, 0];
}

/**
 * Opens on the first of `ports` that can be listened on, answering what `open` made. A port that
 * is held, not an address of this computer or kept back by the system is passed over; any other
 * failure is thrown on. Null when every port was passed over.
 */
export function openOnFirstFreePort<Opened>(
  ports: readonly number[],
  open: (port: number) => Opened,
): Opened | null {
  for (const port of ports) {
    try {
      return open(port);
    } catch (error) {
      ignoreExpected(error, ...PORT_UNAVAILABLE);
    }
  }
  return null;
}
