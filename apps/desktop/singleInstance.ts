/**
 * @module
 * One copy of Notorious per person per computer (ADR-0037, issue #246): a start that finds the
 * app already running asks it to open its window and exits, so there is one core and one agent
 * address. The running copy listens on 127.0.0.1 at a port of the system's choosing and writes
 * that port with a random key into the app data folder, which only the person's own account
 * can read; a request without the key is refused. A lock file settles two starts at once.
 * The file also names the running copy's process, which the new start, being the one the
 * person just started, lets take the foreground, so its window comes to the front. The new start
 * hands over what it was started on (`launchRequest.ts`), a vault folder, as a small body that
 * the running copy reads again before it believes it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant New as A second start
 *   participant File as instance.json (app data)
 *   participant Running as The running app
 *   New->>File: read port and key
 *   New->>Running: POST /open with the key
 *   Running-->>New: 204
 *   Note over Running: opens its window
 *   Note over New: exits
 * ```
 */
import { delay, randomHex } from "@notorious/common";
import { join } from "@std/path";
import {
  type LaunchRequest,
  NO_LAUNCH,
  readBoundedBody,
  readLaunchRequest,
} from "./launchRequest.ts";
import {
  checkJson,
  fieldsOf,
  type InferReadonly,
  nullable,
  number,
  text,
  withFallback,
} from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * Where the running copy says how to reach it, in the app data folder.
 */
export const INSTANCE_FILE = "instance.json";

/**
 * Held by the copy that is starting or running, so two starts at once settle on one.
 */
export const LOCK_FILE = "instance.lock";

/**
 * How long a start waits for another that holds the lock to say how to reach it.
 */
export const CLAIM_WAIT_MS = 3_000;

/**
 * How long a start waits for the running copy to answer.
 */
export const ASK_TIMEOUT_MS = 1_500;

/**
 * The most characters an instance file may hold; a longer one is not an address.
 */
export const MAX_INSTANCE_FILE = 1_000;

/**
 * The running copy's address, as the instance file holds it. Fields it does not describe are
 * left unread, and a process id that is not a whole number Windows could give (or is missing,
 * in a file written before it was kept) is read as null, unknown.
 */
export const INSTANCE_ADDRESS = fieldsOf({
  port: number({ min: 1, max: 65_535, whole: true, description: "The port on 127.0.0.1" }),
  key: text({ max: 64, pattern: /^[0-9a-f]{64}$/, description: "32 random bytes, as hex" }),
  pid: withFallback(nullable(number({ min: 1, max: 0xffffffff, whole: true })), null),
});

/**
 * The running copy's address, typed from `INSTANCE_ADDRESS`.
 */
export type InstanceAddress = InferReadonly<typeof INSTANCE_ADDRESS>;

/**
 * Reads an instance file's text, or null when it is not a well-formed address.
 */
export function readAddress(contents: string): InstanceAddress | null {
  if (contents.length > MAX_INSTANCE_FILE) return null;
  const read = checkJson(INSTANCE_ADDRESS, contents);
  return read.ok ? read.value : null;
}

/**
 * A new key: 32 random bytes, as hex.
 */
export function newKey(): string {
  return randomHex(32);
}

/**
 * True when two keys are the same, taking as long whatever they hold.
 */
export function sameKey(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < given.length; index++) {
    difference |= given.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

/**
 * Lets a process take the foreground (the shell's `allowForeground`).
 */
export type AllowForeground = (pid: number) => void;

/**
 * What asking the copy at an address came to: it said it would open its window; the copy that
 * wrote the address is gone (nothing listens there, or something answers that does not know its
 * key, which is not that copy); or something listens there and did not answer in time, which may
 * be a copy too busy to answer, so it is waited for.
 */
export type Asked = "opened" | "gone" | "unanswered";

/**
 * Whether nobody listens on `port` of 127.0.0.1, found by listening on it for an instant. Asking
 * a port nobody listens on is not quick everywhere: Windows took 2 s to refuse the connection,
 * past `ASK_TIMEOUT_MS`, so the ask always timed out and a stale address was never read as gone
 * (#3991). A listener holds its port exclusively on Windows, Linux and macOS (Deno does not
 * share it), so a bind that works means no copy is there; a bind refused for any reason (in use,
 * a port Windows keeps back, no right to it) answers false, and the port is asked as before, so
 * the answer is never wrong, only slower.
 */
export function portIsFree(port: number): boolean {
  // Port 0 asks for any free port and would always work; a number that is no port is not free.
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return false;
  try {
    Deno.listen({ hostname: "127.0.0.1", port }).close();
    return true;
  } catch (error) {
    // A port in use or held back is not free; anything else is logged, and also is not known free.
    if (
      !(error instanceof Deno.errors.AddrInUse || error instanceof Deno.errors.PermissionDenied)
    ) {
      logError(UnexpectedError.from(error, "shell"));
    }
    return false;
  }
}

/**
 * Asks the copy at `address` to open its window, first letting it come to the front, and tells
 * it what this start was started on; answers what came of it. A port nobody listens on is
 * answered at once, without a connection.
 */
export async function askToOpenAs(
  address: InstanceAddress,
  allow: AllowForeground = () => {},
  launch: LaunchRequest = NO_LAUNCH,
): Promise<Asked> {
  if (portIsFree(address.port)) return "gone";
  try {
    if (address.pid !== null) allow(address.pid);
    const response = await fetch(`http://127.0.0.1:${address.port}/open`, {
      method: "POST",
      headers: { "x-notorious-key": address.key },
      ...(launch.vault === null ? {} : { body: JSON.stringify({ vault: launch.vault }) }),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    await response.body?.cancel();
    // An answer that is not the copy's own (it refuses the key) is from another program that has
    // taken the port since; the copy that wrote the address is gone.
    return response.status === 204 ? "opened" : "gone";
  } catch (error) {
    // A refused or broken connection is how a copy that is gone reads; one that does not answer
    // in time is not known to be gone; anything else is logged, and is not known to be gone either.
    if (error instanceof TypeError) return "gone";
    if (!isUnanswered(error)) logError(UnexpectedError.from(error, "shell"));
    return "unanswered";
  }
}

/**
 * Asks the copy at `address` to open its window; answers whether it said it would.
 */
export async function askToOpen(
  address: InstanceAddress,
  allow: AllowForeground = () => {},
  launch: LaunchRequest = NO_LAUNCH,
): Promise<boolean> {
  return (await askToOpenAs(address, allow, launch)) === "opened";
}

/**
 * True for what `fetch` throws when nothing answers at an address: a refused or broken
 * connection, or the request's time limit.
 */
export function isUnanswered(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  return error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError");
}

/**
 * The copy that runs: it answers later starts until it is released.
 */
export interface RunningInstance {
  readonly address: InstanceAddress;
  /**
   * Stops answering and removes the instance and lock files, at Quit.
   */
  release(): Promise<void>;
}

/**
 * What a start learns: it is the running copy, or another one runs and was asked to open.
 */
export type Claim =
  | { readonly kind: "running"; readonly instance: RunningInstance }
  | { readonly kind: "handed-over" };

/**
 * Reads the running copy's address from the app data folder, or null.
 */
async function currentAddress(folder: string): Promise<InstanceAddress | null> {
  try {
    return readAddress(await Deno.readTextFile(join(folder, INSTANCE_FILE)));
  } catch (error) {
    // No address file means no copy runs; any other failure to read it is logged, and also
    // means none is found.
    if (!(error instanceof Deno.errors.NotFound)) logError(UnexpectedError.from(error, "shell"));
    return null;
  }
}

/**
 * How many times, and how far apart in milliseconds, taking the lock tries again when Windows
 * refuses it for a lock another start has just removed and not yet let go of.
 */
const LOCK_RETRIES = 10;
const LOCK_RETRY_MS = 20;

/**
 * Takes the lock file; answers false when another start holds it. Windows refuses a file that
 * is being removed (a start has removed it and its handle is not yet closed) as access denied,
 * which is tried again a few times; a refusal that stays is thrown.
 */
async function takeLock(folder: string): Promise<boolean> {
  for (let attempt = 0;; attempt++) {
    try {
      const file = await Deno.open(join(folder, LOCK_FILE), { write: true, createNew: true });
      file.close();
      return true;
    } catch (error) {
      if (error instanceof Deno.errors.AlreadyExists) return false;
      if (!(error instanceof Deno.errors.PermissionDenied) || attempt >= LOCK_RETRIES) throw error;
      await delay(LOCK_RETRY_MS);
    }
  }
}

/**
 * Settles whether this start runs the app or hands over to a copy already running, and calls
 * `open` whenever a later start asks this copy to show its window, with what that start was
 * started on. `launch` is what this start itself was started on, handed to the running copy.
 */
export async function claimInstance(
  folder: string,
  open: (launch: LaunchRequest) => void,
  allow: AllowForeground = () => {},
  launch: LaunchRequest = NO_LAUNCH,
): Promise<Claim> {
  const { address: existing, written } = await foundCopy(folder);
  const asked = existing === null ? null : await askToOpenAs(existing, allow, launch);
  if (asked === "opened") return { kind: "handed-over" };
  if (asked === "gone") {
    // The copy that held the lock is gone, which the address it wrote shows: no wait (#3991).
    const stale = staleLockTest(written);
    if (stale !== null) await takeOverLock(folder, stale);
  }
  if (!(await takeLock(folder))) {
    // Another start holds the lock: wait for it to say how to reach it, then hand over.
    const waitedOn = await lockModified(folder);
    const until = performance.now() + CLAIM_WAIT_MS;
    while (performance.now() < until) {
      await delay(100);
      const address = await currentAddress(folder);
      if (address !== null && await askToOpen(address, allow, launch)) {
        return { kind: "handed-over" };
      }
    }
    // Nobody answered: the lock was left by a copy that stopped without releasing it, unless a
    // start took a new one while this waited, which is left alone.
    if (waitedOn !== null) await takeOverLock(folder, (modified) => modified === waitedOn);
    if (!(await takeLock(folder))) return await claimInstance(folder, open, allow, launch);
  }
  return { kind: "running", instance: await serveInstance(folder, open) };
}

/**
 * When the lock file was last written, in milliseconds, or null when there is none.
 */
function lockModified(folder: string): Promise<number | null> {
  return fileModified(join(folder, LOCK_FILE));
}

/**
 * The copy a start found: the address it read, and when that address file was written, in
 * milliseconds, or null for either when there is none.
 */
export interface FoundCopy {
  readonly address: InstanceAddress | null;
  readonly written: number | null;
}

/**
 * Reads the address file and when it was written. The time is read first, on purpose: another
 * start may replace the file at any moment, and a time older than the address read is harmless,
 * while a newer one would make that start's new lock look like the old one (`staleLockTest`).
 */
export async function foundCopy(folder: string): Promise<FoundCopy> {
  const written = await fileModified(join(folder, INSTANCE_FILE));
  return { written, address: await currentAddress(folder) };
}

/**
 * How to tell the lock file left by the copy whose address was `written` then, from a lock taken
 * since: the address is written after the lock is taken, so a lock no newer than the address
 * belongs to that copy, and a newer one was taken by a start that is running or about to, which
 * is waited for. `written` is the time found with the address, never one read later: by then
 * another start may have taken a new lock and written its own address, and both would run. Null
 * when there is no time to judge by.
 */
export function staleLockTest(written: number | null): ((modified: number) => boolean) | null {
  return written === null ? null : (modified) => modified <= written;
}

/**
 * Held for the moment a start takes an old lock away, so two starts that both decided the same
 * old lock must go cannot each remove the other's new one.
 */
export const TAKEOVER_FILE = "instance.lock.takeover";

/**
 * How long a take over guard may stand before it is taken to be left by a start that ended in the
 * middle of it. It is held for a few milliseconds.
 */
export const TAKEOVER_STALE_MS = 10_000;

/**
 * Takes the guard for taking the lock away; false when another start holds it, which is then
 * taking the lock over, and this start goes the waiting way. A guard older than
 * `TAKEOVER_STALE_MS` was left by a start that ended inside it and is cleared first.
 */
async function takeGuard(folder: string): Promise<boolean> {
  const path = join(folder, TAKEOVER_FILE);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      (await Deno.open(path, { write: true, createNew: true })).close();
      return true;
    } catch (error) {
      // A guard being removed reads as access denied on Windows: another start has it.
      if (error instanceof Deno.errors.PermissionDenied) return false;
      if (!(error instanceof Deno.errors.AlreadyExists)) {
        // A folder that cannot be written is logged; the lock is then waited for as any held one.
        if (!(error instanceof Deno.errors.NotFound)) {
          logError(UnexpectedError.from(error, "shell"));
        }
        return false;
      }
    }
    const modified = await fileModified(path);
    if (modified === null || Date.now() - modified < TAKEOVER_STALE_MS) return false;
    await removeIfThere(path);
  }
  return false;
}

/**
 * When the file at `path` was last written, in milliseconds, or null when it is gone or has no
 * time. A file being removed reads as access denied on Windows, and is as good as gone.
 */
async function fileModified(path: string): Promise<number | null> {
  try {
    return (await Deno.stat(path)).mtime?.getTime() ?? null;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.PermissionDenied) {
      return null;
    }
    throw error;
  }
}

/**
 * Takes the lock file away if `isOld` says the lock as written at its time is the one meant to
 * go. The look and the removal are made holding a guard that one start at a time can take, and
 * the lock is looked at again once it is held: a start that decided on an old lock and then
 * lost the race finds the other's new lock, which `isOld` does not name, and leaves it alone. A
 * start that does not get the guard removes nothing; the one that has it is taking the lock
 * over, and this start waits for it as for any held lock.
 */
export async function takeOverLock(
  folder: string,
  isOld: (modified: number) => boolean,
): Promise<void> {
  if (!(await takeGuard(folder))) return;
  try {
    const modified = await lockModified(folder);
    if (modified !== null && isOld(modified)) await removeIfThere(join(folder, LOCK_FILE));
  } finally {
    await removeIfThere(join(folder, TAKEOVER_FILE));
  }
}

/**
 * Removes the file at `path`. A file already gone is what the removal wanted; any other failure
 * is logged and passed over, so a lock that cannot be removed never stops a start or a quit.
 */
async function removeIfThere(path: string): Promise<void> {
  try {
    await Deno.remove(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) logError(UnexpectedError.from(error, "shell"));
  }
}

/**
 * Answers later starts on 127.0.0.1, and writes where to reach this copy.
 */
async function serveInstance(
  folder: string,
  open: (launch: LaunchRequest) => void,
): Promise<RunningInstance> {
  const key = newKey();
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (request) => answer(request, key, open),
  );
  const address = { port: server.addr.port, key, pid: Deno.pid };
  await Deno.writeTextFile(join(folder, INSTANCE_FILE), JSON.stringify(address));
  return {
    address,
    release: async () => {
      await server.shutdown();
      await removeIfThere(join(folder, INSTANCE_FILE));
      await removeIfThere(join(folder, LOCK_FILE));
    },
  };
}

/**
 * One request from a later start: only `POST /open` with the key, from this computer. The body
 * is read only once the key has been checked, to at most `MAX_LAUNCH_BODY` bytes, and a body that
 * is no launch still opens the window.
 */
export async function answer(
  request: Request,
  key: string,
  open: (launch: LaunchRequest) => void,
): Promise<Response> {
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? "";
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return new Response(null, { status: 403 });
  if (request.method !== "POST" || url.pathname !== "/open") {
    return new Response(null, { status: 404 });
  }
  if (!sameKey(request.headers.get("x-notorious-key") ?? "", key)) {
    return new Response(null, { status: 403 });
  }
  open(readLaunchRequest(await readBoundedBody(request)));
  return new Response(null, { status: 204 });
}
