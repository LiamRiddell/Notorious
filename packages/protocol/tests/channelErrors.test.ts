/**
 * @module
 *
 * Typed errors across a thread (ADR-0321): a worker's handler that throws answers with the error
 * in its wire form, the core's channel reads it back as the cause of its `ProtocolError`, a
 * forged error is refused as `wire.unreadable`, and an error a thread leaves unhandled is told
 * to the core before the thread ends, so the supervisor sees why. The fault is injected many
 * times over, and every time the answer is typed and nothing is lost.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ConflictError, isNotoriousError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { ownField } from "@notorious/validation";
import {
  ProtocolError,
  serveWorker,
  WorkerChannel,
  type WorkerLike,
  type WorkerReply,
  type WorkerScope,
} from "../module.ts";

/**
 * A worker double whose replies the test controls.
 */
class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  sent: unknown[] = [];
  terminated = false;
  postMessage(message: unknown): void {
    this.sent.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

/**
 * A worker's scope double with the event target a real `self` has, recording what it posts.
 */
class FakeScope extends EventTarget implements WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  posted: WorkerReply[] = [];
  postMessage(message: WorkerReply): void {
    this.posted.push(message);
  }
  send(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

/**
 * Runs `body` with the error log routed away from the terminal, and answers its lines.
 */
function quietly(body: () => void): string[] {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    body();
  } finally {
    restore();
  }
  return lines;
}

Deno.test("a handler's typed error crosses to the core as its cause, every time", async () => {
  const scope = new FakeScope();
  let thrown = 0;
  serveWorker("vault-io", scope, () => {
    thrown += 1;
    throw new ConflictError({
      code: "vault.busy",
      message: `busy ${thrown}`,
      context: { round: thrown },
    });
  });
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker, "vault-worker");
  // The fault is injected fifty times; each one arrives typed, with its own context.
  for (let round = 1; round <= 50; round++) {
    const pending = channel.call({ type: "vault.anything" });
    const sent = worker.sent.at(-1);
    scope.send(sent);
    worker.reply(scope.posted.at(-1));
    const error = await assertRejects(() => pending, ProtocolError);
    assertEquals(error.reason, "handler_failed");
    assertEquals(error.code, "worker.refused");
    assert(isNotoriousError(error.cause, "vault.busy"));
    assertEquals(error.cause.context, { round });
    assertEquals(error.cause.part, "vault-worker");
  }
  channel.close();
});

Deno.test("a plain throw in a handler arrives as unexpected from that worker", async () => {
  const scope = new FakeScope();
  serveWorker("board", scope, () => {
    throw new RangeError("off the end");
  });
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker, "board-worker");
  const pending = channel.call({ type: "collaboration.open" });
  scope.send(worker.sent.at(-1));
  worker.reply(scope.posted.at(-1));
  const error = await assertRejects(() => pending, ProtocolError);
  assert(isNotoriousError(error.cause, "unexpected"));
  assertEquals(error.cause.part, "board-worker");
  assertEquals(error.cause.recovery, "restart-worker");
  assertEquals(error.cause.message, "off the end");
  channel.close();
});

Deno.test("a forged error in a reply is refused as unreadable, never trusted", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker, "search-worker");
  const pending = channel.ping(1_000);
  const id = ownField(worker.sent[0], "id");
  worker.reply({
    type: "error",
    id,
    code: "handler_failed",
    message: "no",
    error: { kind: "notorious.error", name: "X", code: "core.failed", part: "kernel", message: "" },
  });
  const error = await assertRejects(() => pending, ProtocolError);
  assert(isNotoriousError(error.cause, "wire.unreadable"));
  assertEquals(error.cause.part, "search-worker");
  assertEquals(error.cause.severity, "refusal");
  channel.close();
});

Deno.test("an error a thread leaves unhandled reaches its supervisor as the cause", async () => {
  const scope = new FakeScope();
  serveWorker("board", scope);
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker, "board-worker");
  const failures: ProtocolError[] = [];
  channel.onFailure((error) => failures.push(error));
  const pending = channel.request({ type: "ping", id: 9 });
  const lines = quietly(() => {
    // The thread's own top level fails, as a forgotten promise would.
    const rejection = new Event("unhandledrejection", { cancelable: true });
    Object.defineProperty(rejection, "reason", { value: new TypeError("forgotten") });
    scope.dispatchEvent(rejection);
  });
  assertEquals(lines.length, 1);
  // The notice reaches the core, and then the runtime ends the thread.
  for (const posted of scope.posted) worker.reply(posted);
  worker.onerror?.(new ErrorEvent("error", { message: "forgotten", cancelable: true }));
  const error = await assertRejects(() => pending, ProtocolError);
  assertEquals(error.reason, "closed");
  assertEquals(error.recovery, "restart-worker");
  assert(isNotoriousError(error.cause, "unexpected"));
  assertEquals(error.cause.message, "forgotten");
  assertEquals(failures.length, 1);
  assertEquals(failures[0]?.cause, error.cause);
});

Deno.test("an unhandled notice with no typed error stays a notice", () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const notices: unknown[] = [];
  channel.onNotice((data) => notices.push(data));
  worker.reply({ type: "error", id: null, code: "invalid_message", message: "unreadable" });
  worker.reply({ type: "progress", done: 3 });
  assertEquals(notices.length, 2);
  channel.close();
});
