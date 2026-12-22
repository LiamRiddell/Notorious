/**
 * @module
 * The connection events of a board (#531, ADR-0201): the events a committed change makes
 * (`connectionEventsOf`), the events a refusal makes (`refusedFromCalls`,
 * `refusedFromOperations`), the bounded batch (`batchOf`), the schemas that carry them, and the
 * per-subscriber throttle. Hostile: prototype words as ids, 10,000 connectors in one change,
 * messages that try to smuggle text into an event, a clock that runs backwards.
 */
import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { check } from "@notorious/validation";
import {
  batchOf,
  type BoardOperation,
  type CommandCall,
  CONNECTION_EVENT,
  CONNECTION_EVENT_KINDS,
  CONNECTION_REFUSAL_REASONS,
  connectionEventsOf,
  CONNECTIONS_BATCH,
  type ConnectionsBatch,
  ConnectionThrottle,
  KEPT_CONNECTION_EVENTS,
  MAX_CONNECTION_EVENTS,
  refusedFromCalls,
  refusedFromOperations,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A `connect` edit for connector `id`.
 */
function connect(id: string): BoardOperation {
  return { action: "connect", id, from: "a", to: "b" };
}

Deno.test("connection events: each edit of a connector is one event, in order", () => {
  const operations: BoardOperation[] = [
    connect("c1"),
    { action: "reconnect", id: "c2", end: "to", block: "a", anchor: "auto" },
    { action: "reverse", id: "c3" },
    { action: "line", id: "c4", style: { shape: "curved" } },
    { action: "label", id: "c5", label: "l1", text: "yes" },
    { action: "disconnect", id: "c6" },
  ];
  assertEquals(connectionEventsOf(operations, []), [
    { kind: "added", connector: "c1" },
    { kind: "reconnected", connector: "c2" },
    { kind: "reconnected", connector: "c3" },
    { kind: "restyled", connector: "c4" },
    { kind: "relabelled", connector: "c5" },
    { kind: "removed", connector: "c6" },
  ]);
});

Deno.test("connection events: edits of blocks and stacking tell nothing", () => {
  const operations: BoardOperation[] = [
    { action: "move", id: "a", x: 1, y: 2 },
    { action: "z", item: "connector", id: "c1", z: "a0" },
  ];
  assertEquals(connectionEventsOf(operations, []), []);
  assertEquals(connectionEventsOf([], []), []);
});

Deno.test("connection events: a connector a removed block took with it is told as removed", () => {
  // Removing a block removes its connectors; the edits that undo it put them back with `connect`.
  const events = connectionEventsOf(
    [{ action: "remove", id: "a" }],
    [connect("c1"), connect("c2")],
  );
  assertEquals(events, [
    { kind: "removed", connector: "c1" },
    { kind: "removed", connector: "c2" },
  ]);
});

Deno.test("connection events: an undo's own edits are told once, like any change", () => {
  // The undo of an add is a disconnect: told as removed, once.
  assertEquals(connectionEventsOf([{ action: "disconnect", id: "c1" }], [connect("c1")]), [
    { kind: "removed", connector: "c1" },
  ]);
  // The undo of a removal is a connect: told as added, and its inverse disconnect adds nothing.
  assertEquals(connectionEventsOf([connect("c1")], [{ action: "disconnect", id: "c1" }]), [
    { kind: "added", connector: "c1" },
  ]);
});

Deno.test("connection events: the same kind for one connector is told once", () => {
  const operations: BoardOperation[] = Array.from(
    { length: 50 },
    () => ({ action: "line", id: "c1", style: { width: 3 } }),
  );
  assertEquals(connectionEventsOf(operations, []), [{ kind: "restyled", connector: "c1" }]);
});

Deno.test("connection events: hostile: ids named like inherited properties are plain ids", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const events = connectionEventsOf(
        [connect(word), { action: "line", id: word, style: {} }],
        [],
      );
      const valid = events.every((event) => check(CONNECTION_EVENT, event).ok);
      const named = /^[A-Za-z0-9_-]{1,64}$/.test(word);
      assertEquals(events.length, named ? 2 : 0, word);
      assert(valid, word);
    }
  });
});

Deno.test("connection events: hostile: an id that is not an id is left out, never trusted", () => {
  for (const id of [...TEXT_EDGES, "a b", "x".repeat(65), "", "‮", "​"]) {
    const events = connectionEventsOf([connect(id)], []);
    for (const event of events) assert(check(CONNECTION_EVENT, event).ok, JSON.stringify(id));
  }
  assertEquals(connectionEventsOf([connect("аbc")], []).length, 0);
});

Deno.test("connection events: 10,000 connectors in one change are one bounded batch", () => {
  const operations = Array.from({ length: 10_000 }, (_, at) => connect(`c${at}`));
  const events = connectionEventsOf(operations, []);
  assertEquals(events.length, 10_000);
  const batch = batchOf(BOARD, 7, events);
  assertEquals(batch.events.length, MAX_CONNECTION_EVENTS);
  assertEquals(batch.omitted, 10_000 - MAX_CONNECTION_EVENTS);
  assert(check(CONNECTIONS_BATCH, batch).ok);
  assertEquals(batch.events[0], { kind: "added", connector: "c0" });
});

Deno.test("batch: counts what it cuts, adds what the caller already left out", () => {
  const events = Array.from(
    { length: 3 },
    (_, at) => ({ kind: "added" as const, connector: `c${at}` }),
  );
  assertEquals(batchOf(BOARD, 1, events), { board: BOARD, seq: 1, events, omitted: 0 });
  assertEquals(batchOf(BOARD, 1, events, 5).omitted, 5);
  assertEquals(batchOf(BOARD, 1, [], 0).events, []);
  assert(KEPT_CONNECTION_EVENTS >= MAX_CONNECTION_EVENTS);
});

function call(command: string, input: unknown): CommandCall {
  return { command, input };
}

Deno.test("refusal: a broken rule names the rule and the connector, never the message", () => {
  const calls = [call("board.connector.add", { id: "c9", from: "a", to: "a", refuse: ["self"] })];
  for (const rule of ["self", "repeat", "loop"] as const) {
    const message = `command 1: refused by ${rule}: a note called "Secret plan" joins itself`;
    assertEquals(refusedFromCalls(calls, "invalid", message), {
      kind: "refused",
      connector: "c9",
      reason: rule,
    });
  }
});

Deno.test("refusal: a reconnect that breaks a rule names the moved connector", () => {
  const calls = [
    call("board.block.add", { block: { id: "x" } }),
    call("board.connector.reconnect", { id: "c3", end: "to", block: "a", refuse: ["loop"] }),
  ];
  assertEquals(refusedFromCalls(calls, "invalid", "command 2: refused by loop: a flow runs back"), {
    kind: "refused",
    connector: "c3",
    reason: "loop",
  });
});

Deno.test("refusal: a missing block or connector in a connector command is `missing`", () => {
  const calls = [call("board.connector.style", { ids: ["c1"], patch: {} })];
  assertEquals(refusedFromCalls(calls, "missing", "command 1: no connector c1"), {
    kind: "refused",
    connector: "c1",
    reason: "missing",
  });
  const many = [call("board.connectors.remove", { ids: ["c1", "c2"] })];
  assertEquals(
    refusedFromCalls([call("board.connectors.remove", { ids: [] })], "missing", "command 1: x")
      ?.connector,
    null,
  );
  assertEquals(
    refusedFromCalls([call("board.connector.reverse", { ids: [5] })], "missing", "command 1: x")
      ?.connector,
    null,
  );
  assertEquals(refusedFromCalls(many, "missing", "command 1: no connector c2"), {
    kind: "refused",
    connector: null,
    reason: "missing",
  });
});

Deno.test("refusal: what is no refusal of a connector tells nothing", () => {
  const calls = [call("board.block.move", { id: "a" }), call("board.connector.add", { id: "c1" })];
  assertEquals(refusedFromCalls(calls, "missing", "command 1: no block a"), null);
  assertEquals(refusedFromCalls(calls, "invalid", "command 2: from must be a block"), null);
  assertEquals(refusedFromCalls(calls, "bad_z", "command 2: refused by self: x"), null);
  assertEquals(refusedFromCalls(calls, "invalid", "refused by self: no command prefix"), null);
  assertEquals(
    refusedFromCalls(calls, "invalid", "command 3: refused by self: no third call"),
    null,
  );
  assertEquals(refusedFromCalls(calls, "invalid", "command 0: refused by self: x"), null);
  assertEquals(refusedFromCalls([], "invalid", "command 1: refused by self: x"), null);
});

Deno.test("refusal: hostile: messages and inputs that try to forge an event", async () => {
  const calls = [call("board.connector.add", { id: "c1" })];
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(refusedFromCalls(calls, word, word), null, word);
      assertEquals(
        refusedFromCalls(calls, "invalid", `command 1: refused by ${word}: x`),
        null,
        word,
      );
    }
    // A reason outside the five is not a reason.
    assertEquals(refusedFromCalls(calls, "invalid", "command 1: refused by constructor: x"), null);
    // An id that is a prototype word reads as an id; a non-id or inherited id reads as none.
    const odd = [
      call("board.connector.add", { id: "__proto__" }),
      call("board.connector.add", Object.create({ id: "inherited" })),
      call("board.connector.add", { id: 5 }),
      call("board.connector.add", { id: "bad id" }),
      call("board.connector.add", null),
      call("board.connector.add", "text"),
    ];
    const ids = odd.map((each, at) =>
      refusedFromCalls([each], "invalid", `command 1: refused by self: ${at}`)?.connector
    );
    assertEquals(ids, ["__proto__", null, null, null, null, null]);
    for (const value of VALUE_EDGES) {
      refusedFromCalls([call("board.connector.add", value)], "missing", "command 1: x");
    }
    // Look-alike digits in the command number do not index a call.
    assertEquals(refusedFromCalls(calls, "invalid", "command ١: refused by self: x"), null);
  });
});

Deno.test("refusal: an applied change refused for a lock or a missing item names its first connector", () => {
  const operations: BoardOperation[] = [
    { action: "move", id: "a", x: 0, y: 0 },
    { action: "reconnect", id: "c4", end: "from", block: "a", anchor: "auto" },
    { action: "disconnect", id: "c5" },
  ];
  assertEquals(refusedFromOperations(operations, "locked"), {
    kind: "refused",
    connector: "c4",
    reason: "locked",
  });
  assertEquals(refusedFromOperations(operations, "missing")?.reason, "missing");
  assertEquals(refusedFromOperations(operations, "exists"), null);
  assertEquals(refusedFromOperations(operations, "invalid"), null);
  assertEquals(refusedFromOperations([{ action: "move", id: "a", x: 0, y: 0 }], "locked"), null);
  assertEquals(refusedFromOperations([], "locked"), null);
});

Deno.test("connection event schema: only a kind, a connector id and a reason in the five", () => {
  for (const kind of CONNECTION_EVENT_KINDS) {
    assert(check(CONNECTION_EVENT, { kind, connector: "c1" }).ok, kind);
  }
  for (const reason of CONNECTION_REFUSAL_REASONS) {
    assert(check(CONNECTION_EVENT, { kind: "refused", connector: null, reason }).ok, reason);
  }
  const bad: unknown[] = [
    { kind: "moved", connector: "c1" },
    { kind: "added", connector: "has space" },
    { kind: "added", connector: "c1", reason: "other" },
    { kind: "added", connector: "c1", message: "a note of the board" },
    { kind: "added" },
    ...PROTOTYPE_WORDS,
    ...VALUE_EDGES,
  ];
  bad.forEach((value, at) => assertEquals(check(CONNECTION_EVENT, value).ok, false, `case ${at}`));
});

Deno.test("connections batch schema: bounded events and a whole omitted count", () => {
  const good: ConnectionsBatch = { board: BOARD, seq: 3, events: [], omitted: 0 };
  assert(check(CONNECTIONS_BATCH, good).ok);
  const over = {
    ...good,
    events: Array.from(
      { length: MAX_CONNECTION_EVENTS + 1 },
      () => ({ kind: "added", connector: "c" }),
    ),
  };
  assertEquals(check(CONNECTIONS_BATCH, over).ok, false);
  for (
    const edge of NUMERIC_EDGES.filter((value) => !(Number.isSafeInteger(value) && value >= 0))
  ) {
    assertEquals(check(CONNECTIONS_BATCH, { ...good, omitted: edge }).ok, false, String(edge));
    assertEquals(check(CONNECTIONS_BATCH, { ...good, seq: edge }).ok, false, String(edge));
  }
  assertEquals(check(CONNECTIONS_BATCH, { ...good, board: "not a board" }).ok, false);
});

/**
 * A batch of one added connector, at change `seq`.
 */
function one(seq: number, id = `c${seq}`): ConnectionsBatch {
  return { board: BOARD, seq, events: [{ kind: "added", connector: id }], omitted: 0 };
}

Deno.test("throttle: a burst goes through, then batches are held and merged", () => {
  const throttle = new ConnectionThrottle({ burst: 3, perSecond: 10 });
  assertEquals(throttle.offer(one(1), 0)?.seq, 1);
  assertEquals(throttle.offer(one(2), 0)?.seq, 2);
  assertEquals(throttle.offer(one(3), 0)?.seq, 3);
  assertEquals(throttle.offer(one(4), 0), null);
  assertEquals(throttle.offer(one(5), 0), null);
  assert(throttle.holding);
  assertEquals(throttle.waitMs(0), 100);
  const merged = throttle.release(100);
  assertEquals(merged?.seq, 5);
  assertEquals(merged?.events.map((event) => event.connector), ["c4", "c5"]);
  assert(!throttle.holding);
  assertEquals(throttle.waitMs(100), null);
});

Deno.test("throttle: held batches never grow past one batch, the rest counted", () => {
  const throttle = new ConnectionThrottle({ burst: 1, perSecond: 1 });
  throttle.offer(one(0), 0);
  for (let at = 1; at <= 1_000; at++) assertEquals(throttle.offer(one(at), 0), null);
  const merged = throttle.release(1_000);
  assertEquals(merged?.events.length, MAX_CONNECTION_EVENTS);
  assertEquals(merged?.omitted, 1_000 - MAX_CONNECTION_EVENTS);
  assertEquals(merged?.seq, 1_000);
});

Deno.test("throttle: refills with time, up to the burst and no further", () => {
  const throttle = new ConnectionThrottle({ burst: 2, perSecond: 10 });
  throttle.offer(one(1), 0);
  throttle.offer(one(2), 0);
  assertEquals(throttle.offer(one(3), 0), null);
  assertEquals(throttle.release(1_000_000)?.seq, 3);
  // A long quiet spell refilled only the burst (2), of which the release took one.
  assertEquals(throttle.offer(one(4), 1_000_000)?.seq, 4);
  assertEquals(throttle.offer(one(5), 1_000_000), null);
});

Deno.test("throttle: hostile: a clock that runs backwards or is not a number refills nothing", () => {
  const throttle = new ConnectionThrottle({ burst: 1, perSecond: 1_000 });
  throttle.offer(one(1), 1_000);
  for (const now of [0, -5, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    assertEquals(throttle.offer(one(2), now), null, String(now));
  }
  assert(throttle.holding);
});

Deno.test("throttle: hostile: options that are no limit fall back to the defaults", () => {
  for (const burst of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    for (const perSecond of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const throttle = new ConnectionThrottle({ burst, perSecond });
      assertEquals(throttle.offer(one(1), 0)?.seq, 1);
    }
  }
});
