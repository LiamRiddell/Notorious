import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  ProtocolError,
  serveWorker,
  WorkerChannel,
  type WorkerLike,
  type WorkerReply,
  type WorkerRequest,
  type WorkerScope,
  type WorkingNotice,
} from "../module.ts";
import { ownField } from "@notorious/validation";

/**
 * A worker double whose replies the test controls.
 */
class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  sent: WorkerRequest[] = [];
  terminated = false;
  postMessage(message: WorkerRequest): void {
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
 * A scope double that records what a served worker posts.
 */
class FakeScope implements WorkerScope {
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

const PERMISSIONS = {
  read: "restricted",
  write: "restricted",
  net: "restricted",
  env: "restricted",
  run: "restricted",
  ffi: "restricted",
  sys: "restricted",
} as const;

Deno.test("serveWorker answers a ping with its role and protocol", () => {
  const scope = new FakeScope();
  serveWorker("solve", scope);
  scope.send({ type: "ping", id: 4 });
  const reply = scope.posted[0];
  assert(reply?.type === "pong");
  assertEquals(reply.id, 4);
  assertEquals(reply.role, "solve");
  assertEquals(reply.protocol, 1);
});

Deno.test("serveWorker answers garbage with a named error and keeps the id when it can", () => {
  const scope = new FakeScope();
  serveWorker("board", scope);
  scope.send({ type: "explode", id: 9 });
  scope.send("not an object");
  scope.onmessageerror?.(new MessageEvent("messageerror"));
  assertEquals(scope.posted.map((reply) => [reply.type, reply.id]), [
    ["error", 9],
    ["error", null],
    [
      "error",
      null,
    ],
  ]);
});

Deno.test("WorkerChannel matches replies to requests by id, in any order", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const first = channel.request({ type: "ping", id: 1 });
  const second = channel.request({ type: "ping", id: 2 });
  worker.reply({ type: "pong", id: 2, role: "board", protocol: 1, permissions: PERMISSIONS });
  worker.reply({ type: "pong", id: 1, role: "search", protocol: 1, permissions: PERMISSIONS });
  const [firstReply, secondReply] = [await first, await second];
  assertEquals(firstReply.type === "pong" ? firstReply.role : firstReply.type, "search");
  assertEquals(secondReply.type === "pong" ? secondReply.role : secondReply.type, "board");
  channel.close();
});

Deno.test("WorkerChannel ignores replies with unknown ids and rejects a malformed reply", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const pending = channel.request({ type: "ping", id: 5 });
  worker.reply({ type: "pong", id: 999, role: "board", protocol: 1, permissions: PERMISSIONS });
  worker.reply({
    type: "pong",
    id: 5,
    role: "board",
    protocol: 1,
    permissions: { ...PERMISSIONS, read: "yes" },
  });
  const error = await assertRejects(() => pending, ProtocolError);
  assertEquals(error.reason, "invalid_message");
  channel.close();
});

Deno.test("WorkerChannel times out a silent thread instead of hanging", async () => {
  const channel = new WorkerChannel(new FakeWorker());
  const error = await assertRejects(
    () => channel.request({ type: "ping", id: 1 }, 10),
    ProtocolError,
  );
  assertEquals(error.reason, "timeout");
  channel.close();
});

Deno.test("WorkerChannel refuses a duplicate id and anything after close", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const first = channel.request({ type: "ping", id: 1 }, 50);
  await assertRejects(() => channel.request({ type: "ping", id: 1 }), ProtocolError);
  channel.close();
  assertEquals((await assertRejects(() => first, ProtocolError)).reason, "closed");
  assertEquals((await assertRejects(() => channel.ping(), ProtocolError)).reason, "closed");
  assert(worker.terminated);
  channel.close();
});

Deno.test("WorkerChannel rejects everything waiting when the thread crashes", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const pending = channel.request({ type: "ping", id: 3 });
  worker.onerror?.(new ErrorEvent("error", { message: "boom", cancelable: true }));
  const error = await assertRejects(() => pending, ProtocolError);
  assertEquals(error.reason, "closed");
  assert(error.message.includes("boom"));
  channel.close();
});

Deno.test("WorkerChannel.ping turns an error reply into a ProtocolError", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const pending = channel.ping(1_000);
  const id = ownField(worker.sent[0], "id");
  assert(typeof id === "number", "a ping was sent with its id");
  worker.reply({ type: "error", id, code: "handler_failed", message: "no" });
  assertEquals((await assertRejects(() => pending, ProtocolError)).reason, "handler_failed");
  channel.close();
});

Deno.test("serveWorker offers each message to the thread's own handler first", () => {
  const posted: (WorkerReply | WorkingNotice)[] = [];
  const scope: WorkerScope = {
    onmessage: null,
    onmessageerror: null,
    postMessage: (message) => void posted.push(message),
  };
  // The handler takes "mine", throws on "boom" and passes the rest on, so each path through
  // serveWorker is seen once.
  const taken: unknown[] = [];
  serveWorker("board", scope, (data, ports) => {
    if (ownField(data, "type") === "mine") {
      taken.push([data, ports.length]);
      return true;
    }
    if (ownField(data, "type") === "boom") throw new Error("handler broke");
    return false;
  });
  scope.onmessage?.(new MessageEvent("message", { data: { type: "mine" } }));
  scope.onmessage?.(new MessageEvent("message", { data: { type: "ping", id: 3 } }));
  scope.onmessage?.(new MessageEvent("message", { data: { type: "boom", id: 4 } }));
  scope.onmessage?.(new MessageEvent("message", { data: { type: "other", id: 5 } }));
  assertEquals(taken, [[{ type: "mine" }, 0]]);
  assertEquals(
    posted.map((message) => message.type === "error" ? message.code : message.type),
    [
      "pong",
      "handler_failed",
      "unknown_type",
    ],
  );
});

Deno.test("WorkerChannel tells its supervisor when the thread fails, and stops sending", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const failures: string[] = [];
  channel.onFailure((error) => failures.push(error.reason));
  assertEquals(channel.closed, false);
  worker.onerror?.(new ErrorEvent("error", { message: "out of memory", cancelable: true }));
  assertEquals(failures, ["closed"]);
  assertEquals([channel.closed, worker.terminated], [true, true]);
  await assertRejects(() => channel.ping(), ProtocolError);
  // Closing on purpose is not a failure.
  const other = new FakeWorker();
  const quiet = new WorkerChannel(other);
  quiet.onFailure(() => failures.push("again"));
  quiet.close();
  assertEquals(failures, ["closed"]);
});

Deno.test("WorkerChannel hands messages with no id to its notice listeners, and only those", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const notices: unknown[] = [];
  channel.onNotice((data) => notices.push(data));
  const pending = channel.request({ type: "ping", id: 3 });
  worker.reply({ type: "export.progress", written: 25, total: 60 });
  worker.reply("not an object");
  worker.reply({ type: "pong", id: 3, role: "export", protocol: 1, permissions: PERMISSIONS });
  assertEquals((await pending).type, "pong");
  // The reply went to its request; the two messages with no id went to the listener as sent.
  assertEquals(notices, [{ type: "export.progress", written: 25, total: 60 }, "not an object"]);
  channel.close();
});

Deno.test("channel: a stream hands every message of its id to its listener, in order, and none of another's", () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const heard: unknown[] = [];
  const other: unknown[] = [];
  const first = channel.stream({ type: "stream.start", model: "m" }, (data) => heard.push(data));
  const second = channel.stream({ type: "stream.start", model: "n" }, (data) => other.push(data));
  assert(first.id !== second.id, "each stream has an id of its own");
  assertEquals(ownField(worker.sent[0], "id"), first.id);
  worker.reply({ type: "stream.event", id: first.id, n: 1 });
  worker.reply({ type: "stream.event", id: second.id, n: 2 });
  worker.reply({ type: "stream.event", id: first.id, n: 3 });
  worker.reply({ type: "stream.event", id: 999, n: 4 });
  assertEquals(heard.map((data) => ownField(data, "n")), [1, 3]);
  assertEquals(other.map((data) => ownField(data, "n")), [2]);
});

Deno.test("channel: a stream that has ended hears nothing more, and a request is still answered beside it", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const heard: unknown[] = [];
  const stream = channel.stream({ type: "stream.start" }, (data) => heard.push(data));
  worker.reply({ type: "stream.event", id: stream.id, n: 1 });
  stream.end();
  worker.reply({ type: "stream.event", id: stream.id, n: 2 });
  assertEquals(heard.length, 1);
  const pinging = channel.ping(1_000);
  const request = worker.sent.at(-1);
  worker.reply({
    type: "pong",
    id: ownField(request, "id"),
    role: "model",
    protocol: 1,
    permissions: PERMISSIONS,
  });
  assertEquals((await pinging).type, "pong");
});

Deno.test("channel: a stream on a channel that is closed is refused by name, and closing drops the open streams", () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const heard: unknown[] = [];
  const stream = channel.stream({ type: "stream.start" }, (data) => heard.push(data));
  channel.close();
  worker.reply({ type: "stream.event", id: stream.id });
  assertEquals(heard, []);
  let refused = "";
  try {
    channel.stream({ type: "stream.start" }, () => {});
  } catch (error) {
    refused = error instanceof ProtocolError ? error.reason : "other";
  }
  assertEquals(refused, "closed");
});

Deno.test("channel: a stream whose start message cannot be posted is not left open", () => {
  const worker = new FakeWorker();
  worker.postMessage = () => {
    throw new ProtocolError("closed", "the worker is gone");
  };
  const channel = new WorkerChannel(worker);
  const heard: unknown[] = [];
  let thrown = false;
  try {
    channel.stream({ type: "stream.start" }, (data) => heard.push(data));
  } catch (error) {
    thrown = error instanceof ProtocolError;
  }
  assert(thrown);
  worker.reply({ type: "stream.event", id: 1 });
  assertEquals(heard, []);
});

Deno.test("channel: hostile: a stream message that is not an object, or carries a prototype name, reaches no listener", () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const heard: unknown[] = [];
  const stream = channel.stream({ type: "stream.start" }, (data) => heard.push(data));
  for (const data of [null, "text", 7, [], { id: "__proto__" }, { id: -1 }, { type: "x" }]) {
    worker.reply(data);
  }
  assertEquals(heard, []);
  // A message whose prototype is not a plain object's is not read, whatever its id says.
  worker.reply({ type: "stream.event", id: stream.id, __proto__: { polluted: true } });
  assertEquals(heard.length, 0);
  worker.reply({ type: "stream.event", id: stream.id });
  assertEquals(heard.length, 1);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});
