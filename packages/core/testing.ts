/**
 * @module
 * `@notorious/core/testing`: helpers for the tests, the core's own and the desktop app's, that
 * drive the core through its page bridge in the Core API: a method and its parameters written
 * as one object (`{ type: "board.run", board, ... }`), following a topic, and waiting for an
 * event on it, with each event's data read through its protocol schema rather than trusted.
 */
import { ArgumentOutOfRangeError, TimeoutError } from "@notorious/validation/errors";
import { assert } from "@std/assert";
import {
  APP_SNAPSHOT,
  type AppSnapshotView,
  BOARD_PATCH,
  BOARD_RESULTS,
  BOARD_SNAPSHOT,
  type BoardPatchView,
  type BoardSnapshotView,
  type CoreEvent,
  type CoreReply,
  type NoteResultsView,
  TREE_CHANGE,
  type TreeChangeView,
} from "@notorious/protocol";
import type { PageBridge } from "./src/pageBridge.ts";
export { allowSlowThreadStart, TEST_THREAD_START_TIMEOUT_MS } from "./src/threads.ts";

/**
 * A value as a plain record of its own fields, or an empty one when it is not an object.
 */
export function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/**
 * A command's answer read as the app after it, through the Core API's `APP_SNAPSHOT`: the
 * answer of `app.state` and of every app command. Fails the test when it is anything else.
 */
export function snapshotOf(answer: unknown): AppSnapshotView {
  return APP_SNAPSHOT.read(answer, "answer");
}

/**
 * The open vault in an app command's answer (its id, name and path), failing the test when no
 * vault is open.
 */
export function openVaultOf(answer: unknown): NonNullable<AppSnapshotView["vault"]> {
  const vault = snapshotOf(answer).vault;
  assert(vault !== null, "no vault is open");
  return vault;
}

/**
 * A tree edit's answer read through the Core API's `TREE_CHANGE`: the tree after it, the entry
 * it made and a new board's document. Fails the test when it is anything else.
 */
export function treeChangeOf(answer: unknown): TreeChangeView {
  return TREE_CHANGE.read(answer, "answer");
}

/**
 * A `board.open` answer read through the Core API's `BOARD_SNAPSHOT`: the whole board once.
 * Fails the test when it is anything else.
 */
export function boardOf(answer: unknown): BoardSnapshotView {
  return BOARD_SNAPSHOT.read(answer, "answer");
}

/**
 * Sends `{ type: method, ...params }` as a Core API request. Anything else (null, a list, a
 * message without a text type) is sent as it is, so hostile shapes reach the bridge untouched.
 */
export function send(bridge: PageBridge, message: unknown): Promise<CoreReply> {
  const fields = recordOf(message);
  const method = fields["type"];
  if (typeof method !== "string" || Array.isArray(message)) return bridge.receive(message);
  const params = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "type"));
  return bridge.call(method, params);
}

/**
 * Why a reply refused, or the empty text for one that answered.
 */
export function refusalOf(reply: CoreReply): string {
  return reply.ok ? "" : reply.error.message;
}

/**
 * Sends a request and answers its value as a record, failing on a refusal.
 */
export async function ask(bridge: PageBridge, message: unknown): Promise<Record<string, unknown>> {
  const reply = await send(bridge, message);
  assert(reply.ok, refusalOf(reply));
  return recordOf(reply.value);
}

/**
 * A request that runs a registered vault or app command.
 */
export function command(
  name: string,
  input: Record<string, unknown>,
): { type: "command.run"; command: string; input: Record<string, unknown> } {
  return { type: "command.run", command: name, input };
}

/**
 * Makes a project called "Tests", then runs `vault.board.create` with `input` inside it, and
 * answers the board's tree change as a record. A board needs a parent project (ADR-0186).
 */
export async function askBoard(
  bridge: PageBridge,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const project =
    (await ask(bridge, command("vault.project.create", { name: "Tests" })))["created"];
  assert(typeof project === "string", "the project was not made");
  return await ask(bridge, command("vault.board.create", { ...input, parent: project }));
}

let nextId = 1_000_000;

/**
 * Follows a topic, failing when the core refuses it.
 */
export async function follow(bridge: PageBridge, topic: string): Promise<void> {
  const reply = await bridge.receive({ type: "subscribe", id: nextId++, topic, after: null });
  assert(reply.ok, refusalOf(reply));
}

/**
 * How long a test waits for the page events it looks for before it fails (#1277). One wait of
 * the bridge lasts up to EVENT_WAIT_MS when nothing happens, so a test that took its cursor after
 * the event it wants would otherwise wait that long on every try, for many minutes, rather than
 * fail.
 */
export const EVENT_LIMIT_MS = 30_000;

/**
 * The one method of a page bridge the event helpers call, so a test can hand them a bridge that
 * never answers or answers nonsense.
 */
export type EventSource = Pick<PageBridge, "next">;

/**
 * One wait of `bridge` from `cursor`, or null once `msLeft` pass first. The timer is cleared
 * either way, and the bridge's own wait ends when the bridge closes.
 */
async function nextWithin(
  bridge: EventSource,
  cursor: number,
  msLeft: number,
): Promise<{ readonly cursor: number; readonly events: readonly CoreEvent[] } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), msLeft);
  });
  try {
    return await Promise.race([bridge.next(cursor), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Hands `visit` each event the bridge has after `cursor`, in order, until it answers something
 * other than undefined, and answers that with the cursor of the wait that held the event. Fails
 * naming `what` once `limitMs` pass without it, so an event the test missed (one that came
 * before its cursor) is a failure in seconds and never a stuck run (#1277). A bridge that
 * throws, such as a closed one, fails it at once.
 */
export async function scanEvents<Value>(
  bridge: EventSource,
  cursor: number,
  visit: (event: CoreEvent) => Value | undefined,
  what: string,
  limitMs: number = EVENT_LIMIT_MS,
): Promise<{ readonly value: Value; readonly cursor: number }> {
  if (!Number.isFinite(limitMs) || limitMs <= 0) {
    throw new ArgumentOutOfRangeError({
      message: `limitMs must be a positive number of milliseconds, not ${limitMs}`,
      context: { argument: "limitMs" },
    });
  }
  const end = performance.now() + limitMs;
  let at = cursor;
  while (true) {
    const msLeft = end - performance.now();
    const answer = msLeft > 0 ? await nextWithin(bridge, at, msLeft) : null;
    if (answer === null) {
      throw new TimeoutError({
        message: `${what} did not reach the page within ${limitMs} ms`,
        context: { limitMs },
      });
    }
    for (const event of answer.events) {
      const value = visit(event);
      if (value !== undefined) return { value, cursor: answer.cursor };
    }
    at = answer.cursor;
  }
}

/**
 * Waits for the first event named `name` the bridge has after `cursor`, failing after
 * `limitMs`. Take `cursor` before the request that makes the event: a write is answered only
 * once the vault keeps it (ADR-0317), so its patch can reach the bridge before its answer does.
 */
export async function nextEvent(
  bridge: EventSource,
  cursor: number,
  name: string,
  limitMs: number = EVENT_LIMIT_MS,
): Promise<CoreEvent> {
  const found = await scanEvents(
    bridge,
    cursor,
    (event) => event.name === name ? event : undefined,
    `a ${name} event`,
    limitMs,
  );
  return found.value;
}

/**
 * A board.patch event's patch.
 */
export function patchOf(event: CoreEvent): BoardPatchView {
  return BOARD_PATCH.read(event.data, "data");
}

/**
 * A board.results event's note results.
 */
export function resultsOf(event: CoreEvent): NoteResultsView {
  return BOARD_RESULTS.read(event.data, "data").results;
}

/**
 * Where the bridge's events stand now: the cursor to wait from for the events of a request
 * made after this call.
 */
export async function cursorNow(bridge: EventSource): Promise<number> {
  return (await bridge.next(-1)).cursor;
}
