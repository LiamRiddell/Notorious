/**
 * @module
 * Tests for the page's side of the Core API bridge: requests answer values or the core's
 * reason, a topic's listener hears its snapshot and then its events in order, a page that fell
 * behind follows every topic again for fresh snapshots, and anything malformed or hostile the
 * core could send is dropped without reaching a listener or touching Object.prototype.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BOARD_PATCH, BOARD_REOPENED } from "@notorious/protocol";
import { FormatError } from "@notorious/validation/errors";
import {
  Bridge,
  BridgeError,
  firstRequestId,
  LOST_AFTER,
  type PageEvent,
  readEventData,
  unlessCoreFailed,
} from "../src/bridge.ts";
import { PendingRequests, type RequestStore } from "../src/pendingRequests.ts";
import { fakeCore, settle } from "./fakeCore.ts";

/**
 * Session storage in memory.
 */
function memoryStore(): RequestStore & { value: string | null } {
  const store: RequestStore & { value: string | null } = {
    value: null,
    read: () => store.value,
    write: (value) => {
      store.value = value;
    },
  };
  return store;
}

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board patch that touches nothing.
 */
const EMPTY_PATCH = {
  board: BOARD,
  seq: 2,
  blocks: [],
  removed: [],
  connectors: [],
  disconnected: [],
};

Deno.test("bridge: a request sends a Core API request and answers its value", async () => {
  const core = fakeCore({
    answer: (method) => Promise.resolve(method === "board.presence" ? null : { reopened: true }),
  });
  const bridge = new Bridge(core.bindings, { firstId: 1 });
  assertEquals(await bridge.call("board.presence"), null);
  assertEquals(core.sent[0], { type: "request", id: 1, method: "board.presence", params: {} });
  assertEquals(await bridge.command("a.b", {}, BOARD_REOPENED), { reopened: true });
  assertEquals(core.sent[1], {
    type: "request",
    id: 2,
    method: "command.run",
    params: { command: "a.b", input: {} },
  });
});

Deno.test("bridge: a refusal throws the core's message and its problem", async () => {
  const core = fakeCore({ answer: () => Promise.reject(new Error("no such vault")) });
  const bridge = new Bridge(core.bindings);
  const error = await assertRejects(
    () => bridge.command("a.b", {}, BOARD_REOPENED),
    BridgeError,
  );
  assertEquals(error.message, "no such vault");
  assertEquals(error.problem, undefined);
  // A refusal that carries a problem passes it on, for the screens that act on it.
  const withProblem = new Bridge({
    notoriousRequest: () =>
      Promise.resolve({
        type: "reply",
        id: 1,
        ok: false,
        error: { code: "refused", message: "missing", problem: "missing", retryAfter: null },
      }),
    notoriousEvents: () => new Promise(() => {}),
  });
  const refused = await assertRejects(() => withProblem.call("app.state"), BridgeError);
  assertEquals(refused.problem, "missing");
});

Deno.test("bridge: an unreadable reply is refused by name, never trusted", async () => {
  for (const answer of [null, 7, "ok", {}, { ok: true }, { type: "reply", ok: "yes" }, []]) {
    const bridge = new Bridge({
      notoriousRequest: () => Promise.resolve(answer),
      notoriousEvents: () => new Promise(() => {}),
    });
    const error = await assertRejects(() => bridge.call("app.state"), BridgeError);
    assertEquals(error.message, "the core answered something unreadable");
  }
});

Deno.test("bridge: a topic's listener hears its snapshot, then its events in order", async () => {
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: { seq: 1 } }),
  });
  const bridge = new Bridge(core.bindings);
  const heard: PageEvent[] = [];
  const stop = await bridge.subscribe(`board/${BOARD}`, (event) => heard.push(event));
  // A patch after the snapshot arrives second, with its data readable by its schema.
  core.push(`board/${BOARD}`, "board.patch", EMPTY_PATCH);
  await settle();
  assertEquals(heard.map((event) => event.name), ["board.snapshot", "board.patch"]);
  const patch = heard[1];
  assert(patch !== undefined);
  assertEquals(readEventData(BOARD_PATCH, patch)?.seq, 2);
  assertEquals(bridge.topics, [`board/${BOARD}`]);
  stop();
  await settle();
  assertEquals(core.following(), [], "the last listener to go stops the topic in the core");
  core.push(`board/${BOARD}`, "board.patch", EMPTY_PATCH);
  await settle();
  assertEquals(heard.length, 2, "nothing is heard after stopping");
  stop();
  assertEquals(
    core.sent.filter((message) => Reflect.get(Object(message), "type") === "unsubscribe").length,
    1,
  );
  bridge.stop();
});

Deno.test("bridge: the snapshot is never lost to a subscribe sent before the loop starts", async () => {
  const core = fakeCore();
  const bridge = new Bridge(core.bindings);
  const heard: string[] = [];
  // No start: subscribing starts the loop and waits until it knows where events stand.
  await bridge.subscribe("app", (event) => heard.push(event.name));
  await settle();
  assertEquals(heard, ["app.snapshot"]);
  bridge.stop();
});

Deno.test("bridge: a refused topic throws, and leaves nothing followed", async () => {
  const core = fakeCore({ snapshot: () => Promise.reject(new Error("that vault is not open")) });
  const bridge = new Bridge(core.bindings);
  const error = await assertRejects(
    () => bridge.subscribe("vault/01JB8Q00000000000000000VLT", () => {}),
    BridgeError,
  );
  assertEquals(error.message, "that vault is not open");
  assertEquals(bridge.topics, []);
  bridge.stop();
});

Deno.test("bridge: a page that fell behind follows each topic again for a fresh snapshot", async () => {
  let snapshots = 0;
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: { count: ++snapshots } }),
  });
  const bridge = new Bridge(core.bindings);
  const heard: string[] = [];
  await bridge.subscribe(`board/${BOARD}`, (event) => heard.push(event.name));
  await settle();
  core.restart();
  await settle(20);
  assertEquals(heard, ["board.snapshot", "board.snapshot"]);
  assertEquals(snapshots, 2);
  bridge.stop();
});

Deno.test("bridge: refresh sends a fresh snapshot only for a topic the page follows", async () => {
  const core = fakeCore();
  const bridge = new Bridge(core.bindings);
  const heard: string[] = [];
  await bridge.refresh("app");
  assertEquals(core.sent, [], "a topic not followed is not subscribed by a refresh");
  await bridge.subscribe("app", (event) => heard.push(event.name));
  await bridge.refresh("app");
  await settle();
  assertEquals(heard, ["app.snapshot", "app.snapshot"]);
  bridge.stop();
});

Deno.test("bridge: malformed and hostile events are dropped without reaching a listener", async () => {
  const hostile: unknown[] = [
    null,
    "event",
    { type: "event" },
    { type: "event", topic: "app", seq: 0, name: "app.changed", data: {} },
    { type: "event", topic: "app", seq: 1, name: "<script>", data: {} },
    { type: "event", topic: 7, seq: 1, name: "app.changed", data: {} },
    ...PROTOTYPE_WORDS.map((word) => ({
      type: "event",
      topic: word,
      seq: 1,
      name: "a.b",
      data: {},
    })),
    JSON.parse(
      '{"type":"event","topic":"__proto__","seq":1,"name":"a.b","data":{"__proto__":{"polluted":1}}}',
    ),
  ];
  // The first answer says where events stand; the second carries the hostile events.
  let calls = 0;
  const bridge = new Bridge({
    notoriousRequest: () => Promise.resolve({ type: "reply", id: 1, ok: true, value: null }),
    notoriousEvents: () => {
      calls++;
      if (calls === 1) return Promise.resolve({ cursor: 0, events: [], restart: true });
      if (calls === 2) return Promise.resolve({ cursor: 1, events: hostile, restart: false });
      return new Promise(() => {});
    },
  });
  // None of them may reach a listener or Object.prototype.
  const heard: string[] = [];
  await expectPrototypeUntouched(async () => {
    await bridge.subscribe("app", (event) => heard.push(event.name));
    await settle();
  });
  assertEquals(heard, [], "nothing malformed or for a topic not followed is heard");
  bridge.stop();
});

Deno.test("bridge: an unreadable events answer is retried, not trusted", async () => {
  let calls = 0;
  const bridge = new Bridge({
    notoriousRequest: () => Promise.resolve({ type: "reply", id: 1, ok: true, value: null }),
    notoriousEvents: () => {
      calls++;
      return calls === 1 ? Promise.resolve({ cursor: -4, events: "x" }) : new Promise(() => {});
    },
  });
  bridge.start();
  await settle(600);
  assert(calls >= 2, "the loop asks again after an answer it could not read");
  bridge.stop();
});

Deno.test("bridge: readEventData reads data against its schema, or answers null", () => {
  const event = (data: unknown): PageEvent => ({ topic: `board/${BOARD}`, name: "x", data });
  assertEquals(readEventData(BOARD_PATCH, event(EMPTY_PATCH))?.board, BOARD);
  assertEquals(readEventData(BOARD_PATCH, event({ ...EMPTY_PATCH, seq: -1 })), null);
  assertEquals(readEventData(BOARD_PATCH, event(null)), null);
  assertEquals(readEventData(BOARD_PATCH, event({ ...EMPTY_PATCH, board: "__proto__" })), null);
  // The blocks someone else changed (ADR-0166): ids, or left out by an older core.
  const others = { ...EMPTY_PATCH, changedByOthers: ["n1", "n2"] };
  assertEquals(readEventData(BOARD_PATCH, event(others))?.changedByOthers, ["n1", "n2"]);
  assertEquals(readEventData(BOARD_PATCH, event(EMPTY_PATCH))?.changedByOthers, undefined);
  for (const bad of [["a b"], [7], "n1", [null], ["x".repeat(65)]]) {
    assertEquals(readEventData(BOARD_PATCH, event({ ...EMPTY_PATCH, changedByOthers: bad })), null);
  }
  // The blocks an agent changed (#1715) read the same way.
  const agents = { ...EMPTY_PATCH, changedByAgents: ["n1"] };
  assertEquals(readEventData(BOARD_PATCH, event(agents))?.changedByAgents, ["n1"]);
  assertEquals(readEventData(BOARD_PATCH, event(EMPTY_PATCH))?.changedByAgents, undefined);
  for (const bad of [["a b"], [7], "n1", [null], ["x".repeat(65)]]) {
    assertEquals(readEventData(BOARD_PATCH, event({ ...EMPTY_PATCH, changedByAgents: bad })), null);
  }
});

Deno.test("bridge: fromWindow finds the bound functions, or answers undefined", async () => {
  assertEquals(Bridge.fromWindow({}), undefined);
  assertEquals(Bridge.fromWindow(null), undefined);
  assertEquals(Bridge.fromWindow("window"), undefined);
  assertEquals(Bridge.fromWindow({ bindings: { notoriousRequest: 1 } }), undefined);
  assertEquals(Bridge.fromWindow({ bindings: null }), undefined);
  const core = fakeCore({ answer: () => Promise.resolve(null) });
  const bridge = Bridge.fromWindow({ bindings: core.bindings });
  assert(bridge !== undefined);
  assertEquals(await bridge.call("board.presence"), null);
  // deno desktop's bindings is a proxy whose typeof is "function"; the page still finds it.
  const runtime = new Proxy(function bindings() {}, {
    get: (_target, name) => Reflect.get(core.bindings, name),
  });
  const fromRuntime = Bridge.fromWindow({ bindings: runtime });
  assert(fromRuntime !== undefined);
  assertEquals(await fromRuntime.call("board.presence"), null);
});

Deno.test("bridge: a page that fell behind follows each topic again from the last event it heard", async () => {
  const core = fakeCore({ snapshot: () => Promise.resolve({ name: "board.snapshot", data: {} }) });
  const bridge = new Bridge(core.bindings, { firstId: 1 });
  const topic = `board/${BOARD}`;
  const heard: string[] = [];
  await bridge.subscribe(topic, (event) => heard.push(event.name));
  core.push(topic, "board.patch", EMPTY_PATCH);
  core.push(topic, "board.patch", EMPTY_PATCH);
  await settle();
  assertEquals(heard, ["board.snapshot", "board.patch", "board.patch"]);
  core.restart();
  await settle(20);
  const subscribes = core.sent.filter((message) =>
    Reflect.get(Object(message), "type") === "subscribe"
  );
  assertEquals(Reflect.get(Object(subscribes.at(-1)), "after"), 3, "resumes after event 3");
  bridge.stop();
});

Deno.test("bridge: an event heard already is dropped, and a snapshot starts the count over", async () => {
  const core = fakeCore({ snapshot: () => Promise.resolve({ name: "board.snapshot", data: {} }) });
  const bridge = new Bridge(core.bindings);
  const topic = `board/${BOARD}`;
  const heard: string[] = [];
  await bridge.subscribe(topic, (event) => heard.push(`${event.name}`));
  core.push(topic, "board.patch", EMPTY_PATCH);
  await settle();
  // The same numbered event sent again (a topic resumed) reaches the listener once.
  core.resend(topic, 2, "board.patch", EMPTY_PATCH);
  core.resend(topic, 1, "board.patch", EMPTY_PATCH);
  await settle();
  assertEquals(heard, ["board.snapshot", "board.patch"]);
  // A topic followed anew starts from 1, and its snapshot is heard although 1 is below 2.
  core.resend(topic, 1, "board.snapshot", {});
  core.resend(topic, 2, "board.patch", EMPTY_PATCH);
  await settle();
  assertEquals(heard, ["board.snapshot", "board.patch", "board.snapshot", "board.patch"]);
  bridge.stop();
});

Deno.test("firstRequestId: a whole number from 1 below 2^51, whatever the random source gives", () => {
  assertEquals(firstRequestId(() => 0), 1);
  assertEquals(firstRequestId(() => 0.5), 2 ** 50 + 1);
  for (const drawn of [-1, 1, 2, Number.NaN, Number.POSITIVE_INFINITY, 0.9999999999999999]) {
    const id = firstRequestId(() => drawn);
    assert(Number.isSafeInteger(id) && id >= 1 && id <= 2 ** 51, `${drawn} gave ${id}`);
  }
  assertNotEquals(firstRequestId(), firstRequestId());
});

Deno.test("bridge: a request that changes something is kept until answered, then forgotten", async () => {
  const store = memoryStore();
  let answer: (value: unknown) => void = () => {};
  const core = fakeCore({ answer: () => new Promise((resolve) => (answer = resolve)) });
  const bridge = new Bridge(core.bindings, { pending: new PendingRequests(store), firstId: 40 });
  const running = bridge.call("board.run", { board: BOARD, commands: [] });
  assertEquals(new PendingRequests(store).waiting.map((request) => request.id), [40]);
  answer({ ok: true, seq: null });
  await running;
  assertEquals(new PendingRequests(store).waiting, []);
  // A read is never kept.
  const reading = bridge.call("board.presence");
  assertEquals(store.value, null);
  answer(null);
  await reading;
});

Deno.test("bridge: a refused request is forgotten; one that never reached the core is kept", async () => {
  const store = memoryStore();
  const refusing = fakeCore({ answer: () => Promise.reject(new Error("locked")) });
  const bridge = new Bridge(refusing.bindings, { pending: new PendingRequests(store) });
  await assertRejects(() => bridge.call("board.run", { board: BOARD }), BridgeError);
  assertEquals(new PendingRequests(store).waiting, []);
  const unloading = new Bridge({
    notoriousRequest: () => Promise.reject(new TypeError("the page is unloading")),
    notoriousEvents: () => new Promise(() => {}),
  }, { pending: new PendingRequests(store), firstId: 9 });
  // A request that never reached the core is a BridgeError too (ADR-0326), unanswered, with the
  // binding's own failure as its cause, and it stays kept.
  const unanswered = await assertRejects(
    () => unloading.call("board.run", { board: BOARD }),
    BridgeError,
  );
  assertEquals([unanswered.code, unanswered.reached], ["bridge.unanswered", false]);
  assert(unanswered.cause instanceof TypeError);
  assertEquals(new PendingRequests(store).waiting.map((request) => request.id), [9]);
});

Deno.test("bridge: every failed call is a BridgeError, and only a core failure is passed over", async () => {
  const refused = new BridgeError("locked");
  assertEquals([refused.code, refused.reached, refused.part], ["bridge.refused", true, "core"]);
  assertEquals(unlessCoreFailed(refused, "fallback"), "fallback");
  assertEquals(unlessCoreFailed(new FormatError(), 1), 1);
  // A failure that is no core failure (a bug in the page's own code) is thrown on.
  for (const thrown of [new TypeError("bug"), "text", null, ...PROTOTYPE_WORDS]) {
    let rethrown: unknown = undefined;
    try {
      unlessCoreFailed(thrown, "fallback");
    } catch (error) {
      rethrown = error;
    }
    assertEquals(rethrown, thrown);
  }
  // A binding that rejects with anything at all, a hostile value included, is unanswered.
  for (const thrown of [new Error("gone"), undefined, { toString: () => "x" }]) {
    const bridge = new Bridge({
      notoriousRequest: () => Promise.reject(thrown),
      notoriousEvents: () => new Promise(() => {}),
    });
    const error = await assertRejects(() => bridge.call("app.state"), BridgeError);
    assertEquals([error.reached, error.cause], [false, thrown]);
  }
});

Deno.test("bridge: a listener that throws is reported to the watchdog, not counted as a lost core", async () => {
  const reported: unknown[] = [];
  const hear = (event: Event) => {
    event.preventDefault();
    reported.push(Reflect.get(event, "error"));
  };
  globalThis.addEventListener("error", hear);
  let calls = 0;
  const bridge = new Bridge({
    notoriousRequest: () => new Promise(() => {}),
    notoriousEvents: () => {
      calls++;
      return calls <= LOST_AFTER + 1
        ? Promise.resolve({ cursor: calls, events: [], restart: false, core: "recovered" })
        : new Promise(() => {});
    },
  });
  const heard: boolean[] = [];
  bridge.onConnection((connected) => heard.push(connected));
  const broken = new TypeError("a listener's own bug");
  bridge.onRecovery(() => {
    throw broken;
  });
  bridge.start();
  // Each answer's recovery word reaches the listener, which throws every time.
  while (reported.length < LOST_AFTER + 1) await new Promise((resolve) => setTimeout(resolve, 50));
  bridge.stop();
  await new Promise((resolve) => setTimeout(resolve, 600));
  globalThis.removeEventListener("error", hear);
  // Each throw went to the watchdog, and the core, which answered every time, was never lost.
  assertEquals(reported.slice(0, LOST_AFTER + 1), Array(LOST_AFTER + 1).fill(broken));
  assertEquals(heard, []);
  assert(bridge.connected);
});

Deno.test("bridge: resend sends each kept request again with its own id, and forgets it once answered", async () => {
  const store = memoryStore();
  const earlier = new PendingRequests(store);
  earlier.keep({ id: 77, method: "board.run", params: { board: BOARD } });
  earlier.keep({ id: 78, method: "command.run", params: { command: "a.b" } });
  const core = fakeCore({
    answer: (method) =>
      method === "command.run" ? Promise.reject(new Error("no")) : Promise.resolve(1),
  });
  const bridge = new Bridge(core.bindings, { pending: new PendingRequests(store) });
  await bridge.resend();
  assertEquals(
    core.sent.map((message) => Reflect.get(Object(message), "id")),
    [77, 78],
  );
  assertEquals(new PendingRequests(store).waiting, [], "answered or refused, both are done");
});

Deno.test("bridge: the core counts as stopped after failed events calls, and back once one answers (#237)", async () => {
  let calls = 0;
  let answer: () => void = () => {};
  const back = new Promise<void>((resolve) => answer = resolve);
  const bridge = new Bridge({
    notoriousRequest: () => new Promise(() => {}),
    notoriousEvents: () => {
      calls++;
      // The core stopped for a while, then answers again.
      if (calls <= LOST_AFTER + 1) return Promise.reject(new Error("the core stopped"));
      answer();
      return calls === LOST_AFTER + 2
        ? Promise.resolve({ cursor: 0, events: [], restart: true })
        : new Promise(() => {});
    },
  });
  const heard: boolean[] = [];
  const stop = bridge.onConnection((connected) => heard.push(connected));
  assert(bridge.connected);
  bridge.start();
  await back;
  await settle();
  // One failure is a hiccup; LOST_AFTER in a row tell once, and the answer tells once.
  assertEquals(heard, [false, true]);
  assert(bridge.connected);
  stop();
  bridge.stop();
});

Deno.test("bridge: a listener that stopped listening hears nothing more", async () => {
  const bridge = new Bridge({
    notoriousRequest: () => new Promise(() => {}),
    notoriousEvents: () => Promise.reject(new Error("down")),
  });
  const heard: boolean[] = [];
  bridge.onConnection((connected) => heard.push(connected))();
  bridge.start();
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  bridge.stop();
  assertEquals(heard, []);
  assertEquals(bridge.connected, false);
});
