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
 * Asks the copy at `address` to open its window, first letting it come to the front, and tells
 * it what this start was started on; answers whether it said it would.
 */
export async function askToOpen(
  address: InstanceAddress,
  allow: AllowForeground = () => {},
  launch: LaunchRequest = NO_LAUNCH,
): Promise<boolean> {
  try {
    if (address.pid !== null) allow(address.pid);
    const response = await fetch(`http://127.0.0.1:${address.port}/open`, {
      method: "POST",
      headers: { "x-notorious-key": address.key },
      ...(launch.vault === null ? {} : { body: JSON.stringify({ vault: launch.vault }) }),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.status === 204;
  } catch (error) {
    // A copy that is gone or does not answer in time (a refused connection, the timeout) is
    // how a stale address reads, and answers false; anything else is logged, and answers false.
    if (!isUnanswered(error)) logError(UnexpectedError.from(error, "shell"));
    return false;
  }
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
 * Takes the lock file; answers false when another start holds it.
 */
async function takeLock(folder: string): Promise<boolean> {
  try {
    const file = await Deno.open(join(folder, LOCK_FILE), { write: true, createNew: true });
    file.close();
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.AlreadyExists) return false;
    throw error;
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
  const existing = await currentAddress(folder);
  if (existing !== null && await askToOpen(existing, allow, launch)) {
    return { kind: "handed-over" };
  }
  if (!(await takeLock(folder))) {
    // Another start holds the lock: wait for it to say how to reach it, then hand over.
    const until = performance.now() + CLAIM_WAIT_MS;
    while (performance.now() < until) {
      await delay(100);
      const address = await currentAddress(folder);
      if (address !== null && await askToOpen(address, allow, launch)) {
        return { kind: "handed-over" };
      }
    }
    // Nobody answered: the lock was left by a copy that stopped without releasing it.
    await removeIfThere(join(folder, LOCK_FILE));
    if (!(await takeLock(folder))) return await claimInstance(folder, open, allow, launch);
  }
  return { kind: "running", instance: await serveInstance(folder, open) };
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
