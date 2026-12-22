/**
 * @module
 * Keeps the Code Mode smoke run (#3108) from talking to another Notorious. The agent gateway
 * listens on one fixed local port (`DEFAULT_MCP_PORT`). An app that cannot bind it runs with no
 * gateway, and the core still answers a new agent's key with that fixed address, so a run started
 * while the person's own Notorious was open sent its fresh key to the other app's gateway and read
 * a 401 ("the gateway refused to start a session"), which looked like a fault of the build. The
 * agent keys themselves are not shared: each app keeps them, hashed, in its own data folder, and
 * the run points that folder into its scratch folder.
 *
 * The run asks Windows who listens on the port, before it starts the app (refusing, and naming the
 * program and its process id) and again once the agent is made (the app it started must be the
 * one that holds the port). The reading is `netstat -ano`, whose lines are parsed here.
 *
 * ```mermaid
 * flowchart LR
 *   Before[netstat before the start] -->|port held| Refuse[refuse, naming the holder]
 *   Before -->|free| Start[start the app, make the agent]
 *   Start --> After[netstat after]
 *   After -->|held by another process| Fail[fail, naming the holder]
 *   After -->|held by the app| Go[open the session]
 * ```
 */
import { ArgumentError, InvalidOperationError } from "@notorious/validation/errors";
import { descendantsOf, type ProcessRow } from "./codeModeProtocol.ts";

/**
 * The process ids that listen on `port` on this computer, read from the text `netstat -ano -p tcp`
 * wrote, in the order they appear, each once. `-p tcp` lists IPv4 only, which is enough: the
 * gateway binds 127.0.0.1. A listening row is told by its foreign address, `0.0.0.0:0`, and not by
 * its state word, which Windows translates (`LISTENING` is another word on a German or French
 * Windows); a connection has a real foreign address. Only a local address of this computer counts
 * (127.0.0.1 or `0.0.0.0`). A line that is not a table row is passed over; a port that is not a
 * port number is refused with an `ArgumentError`.
 */
export function listenersOf(netstat: string, port: number): number[] {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new ArgumentError({ message: "the port to look for is not a port number" });
  }
  const found: number[] = [];
  for (const line of netstat.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    const [, local = "", foreign = "", , id = ""] = columns;
    if (columns.length !== 5 || foreign !== "0.0.0.0:0" || !/^\d{1,10}$/.test(id)) continue;
    if (!isLocalAddress(local, port)) continue;
    const processId = Number(id);
    if (!found.includes(processId)) found.push(processId);
  }
  return found;
}

/**
 * True when `address` (`host:port`) is `port` on 127.0.0.1 or every IPv4 address.
 */
function isLocalAddress(address: string, port: number): boolean {
  const split = address.lastIndexOf(":");
  if (split < 0 || address.slice(split + 1) !== String(port)) return false;
  return ["127.0.0.1", "0.0.0.0"].includes(address.slice(0, split));
}

/**
 * The sentence that names who holds the gateway's port: the program when it is known, and the
 * process id.
 */
export function holderSentence(processId: number, imageName: string | null): string {
  const program = imageName === null ? "a process" : imageName;
  return `${program} (process ${processId}) is listening on the gateway's port`;
}

/**
 * Refuses the run when something listens on `port` before the app is started, with an
 * `InvalidOperationError` that names the holder. Answers when nobody does.
 */
export function refuseTakenPort(
  listeners: readonly number[],
  imageNames: ReadonlyMap<number, string>,
  port: number,
): void {
  const [first] = listeners;
  if (first === undefined) return;
  throw new InvalidOperationError({
    message: `${holderSentence(first, imageNames.get(first) ?? null)} ${port}. ` +
      "The smoke would send its key to that program's gateway, not its own. If it is Notorious, " +
      "close it, or run the smoke when no other copy is open.",
    context: { port, holders: listeners.length },
  });
}

/**
 * The listeners on the port that are neither the app the run started nor a process it started
 * (`ownIds`): empty when the gateway the key is for is the run's own.
 */
export function strangersOnPort(
  listeners: readonly number[],
  ownIds: ReadonlySet<number>,
): number[] {
  return listeners.filter((id) => !ownIds.has(id));
}

/**
 * The process ids that count as the run's own when the listeners of the gateway's port are
 * checked. With a listing that has parents (`cim`) they are the app and everything it started.
 * With the task list (`tasklist`), which has no parent, they are the app and every process of the
 * app's image that was not running before the app started (`before`), so a gateway held by one of
 * the app's own child processes is not taken for another program's.
 */
export function ownIdsOf(
  rows: readonly ProcessRow[],
  appId: number,
  hasParents: boolean,
  before: ReadonlySet<number>,
): Set<number> {
  if (hasParents) return new Set([appId, ...descendantsOf(rows, appId)]);
  return new Set([appId, ...rows.map((row) => row.processId).filter((id) => !before.has(id))]);
}
