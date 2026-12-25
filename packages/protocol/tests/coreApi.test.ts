import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PATH_ESCAPES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  anything,
  APPROVAL_REQUEST,
  type ApprovalRequest,
  constant,
  CORE_ERROR_CODES,
  CORE_EVENTS,
  CORE_METHODS,
  CORE_SERVER_SCHEMAS,
  coreApiDocument,
  type CoreClientMessage,
  coreErrorReply,
  type CoreServerMessage,
  factsOfContext,
  InputError,
  MAX_ACCESS_REASON,
  MAX_ACTIVITY_BLOCKS,
  MAX_ACTIVITY_PAGE,
  MAX_CORE_ERROR,
  MAX_DIALOG_TITLE,
  MAX_NAME,
  MAX_REFUSAL_MESSAGE,
  MAX_RUN_OPERATIONS,
  MAX_SEARCH_DESCRIBED,
  MAX_SEARCH_HITS,
  MAX_SEARCH_QUERY,
  MAX_START_FOLDER,
  MAX_THREAD_MESSAGE,
  MAX_THREAD_PAGE,
  MAX_TIMELINE_PAGE,
  MAX_TOPIC,
  nothing,
  PAGE_BUILD_PATTERN,
  parseTopic,
  readCoreClientMessage,
  readCoreServerMessage,
  REPLAY_SESSION_PATTERN,
  THREAD_SNAPSHOT_PAGE,
  TOPIC_KIND_NAMES,
  topicName,
  topicPattern,
  WRITE_RESULT,
} from "../module.ts";
import { check, dictionary, fieldsOf, list, read, text, unknownValue } from "@notorious/validation";

const BOARD = "01JB8Q00000000000000000BEN";
const THREAD = "01JB8Q00000000000000000THD";
const MESSAGE = {
  id: "01JB8Q00000000000000000MSG",
  author: { kind: "person", name: "Sam" },
  at: 1_700_000_000_000,
  kind: "request",
  text: "Lay out Q3 by week",
} as const;
const CYRILLIC_A = String.fromCodePoint(0x430);
const BLOCK = {
  id: "n1",
  kind: "note",
  x: -10.5,
  y: 20,
  w: 320,
  h: 200,
  title: "Trip",
  text: "Flights: 2 x 640",
  parent: null,
  collapsed: false,
  z: "V",
  locked: true,
  lockedBy: { kind: "agent", name: "Research agent" },
  style: {},
} as const;

/**
 * One request for each method, with ordinary parameters.
 */
const REQUESTS: CoreClientMessage[] = [
  { type: "request", id: 1, method: "app.state", params: {} },
  {
    type: "request",
    id: 2,
    method: "command.run",
    params: { command: "vault.board.create", input: { name: "x" } },
  },
  { type: "request", id: 3, method: "board.open", params: { board: BOARD } },
  {
    type: "request",
    id: 4,
    method: "board.run",
    params: {
      board: BOARD,
      commands: [{ command: "board.block.move", input: { id: "n1", x: 1, y: 2 } }],
      note: null,
      group: "edit-1",
    },
  },
  { type: "request", id: 5, method: "board.history", params: { board: BOARD, step: "undo" } },
  {
    type: "request",
    id: 52,
    method: "board.break",
    params: { board: BOARD, blocks: ["n1", "s1"] },
  },
  { type: "request", id: 53, method: "board.sync", params: { board: BOARD } },
  {
    type: "request",
    id: 51,
    method: "board.edit",
    params: { board: BOARD, block: "n1", phase: "begin" },
  },
  {
    type: "request",
    id: 6,
    method: "board.presence",
    params: { board: BOARD, cursor: { x: 1, y: -2 }, selection: ["n1"] },
  },
  {
    type: "request",
    id: 60,
    method: "board.vote",
    params: { board: BOARD, action: "place", block: "n1" },
  },
  {
    type: "request",
    id: 61,
    method: "solve.suggest",
    params: { board: BOARD, note: "n1", line: 3, text: "5 kilo", at: 6 },
  },
  {
    type: "request",
    id: 62,
    method: "solve.tokens",
    params: { board: BOARD, note: "n1", lines: [{ line: 3, text: "3 km to miles" }] },
  },
  {
    type: "request",
    id: 63,
    method: "board.image.answer",
    params: {
      request: "image-1",
      image: { data: "iVBORw==", width: 10, height: 8, scale: 2, scaledDown: false },
      refusal: null,
    },
  },
  { type: "subscribe", id: 7, topic: `board/${BOARD}`, after: null },
  { type: "subscribe", id: 8, topic: "app", after: 41 },
  { type: "unsubscribe", id: 9, topic: `board/${BOARD}` },
  { type: "request", id: 10, method: "app.close.check", params: {} },
  { type: "request", id: 11, method: "app.close.seen", params: {} },
  { type: "request", id: 64, method: "app.window.shown", params: { shown: false } },
  {
    type: "request",
    id: 12,
    method: "app.agent.answer",
    params: {
      request: "approval-1",
      allow: true,
      reach: "project",
      board: null,
      project: "0@123",
      remember: false,
    },
  },
  {
    type: "request",
    id: 13,
    method: "app.folder.choose",
    params: { title: "Choose a folder", startIn: null },
  },
  {
    type: "request",
    id: 28,
    method: "app.file.save",
    params: {
      title: "Export Trip budget",
      startIn: null,
      fileName: "Trip budget.canvas",
      extension: "canvas",
      typeName: "JSON Canvas",
    },
  },
  {
    type: "request",
    id: 14,
    method: "activity.list",
    params: {
      vault: BOARD,
      board: null,
      thread: "t-1",
      writer: "agent",
      name: null,
      before: 40,
      limit: 50,
    },
  },
  { type: "request", id: 15, method: "replay.open", params: { board: BOARD } },
  {
    type: "request",
    id: 16,
    method: "replay.seek",
    params: { session: "r-1", at: { time: 1_700_000_000_000 }, full: true },
  },
  {
    type: "request",
    id: 17,
    method: "replay.timeline",
    params: { session: "r-1", from: 0, limit: 100, author: { kind: "agent", name: null } },
  },
  {
    type: "request",
    id: 18,
    method: "replay.compare",
    params: { session: "r-1", from: { index: -1 }, to: { index: 4 } },
  },
  { type: "request", id: 19, method: "replay.close", params: { session: "r-1" } },
  {
    type: "request",
    id: 1754,
    method: "content.window.open",
    params: { board: BOARD, block: "t1", request: { start: 0, count: 60, fields: ["name"] } },
  },
  {
    type: "request",
    id: 1755,
    method: "content.window.close",
    params: { board: BOARD, subscription: 3 },
  },
  {
    type: "request",
    id: 20,
    method: "thread.post",
    params: { thread: THREAD, text: "Lay out Q3 by week", kind: "request" },
  },
  {
    type: "request",
    id: 21,
    method: "thread.read",
    params: { thread: THREAD, before: null, limit: 50 },
  },
  { type: "subscribe", id: 22, topic: `thread/${THREAD}`, after: null },
  { type: "request", id: 23, method: "image.store", params: { data: "iVBORw0KGgo=" } },
  {
    type: "request",
    id: 24,
    method: "image.read",
    params: { asset: `${"0123456789abcdef".repeat(4)}.png` },
  },
  {
    type: "request",
    id: 25,
    method: "search.query",
    params: { query: "quarter plan", limit: 20, kinds: ["note"], boards: [BOARD] },
  },
  {
    type: "request",
    id: 26,
    method: "file.store",
    params: { data: "JVBERi0xLjQ=", name: "Plan.pdf" },
  },
  {
    type: "request",
    id: 27,
    method: "search.describe",
    params: { hits: [{ board: BOARD, id: "n1" }], words: ["quarter", "plan"] },
  },
];

/**
 * Replies and one event of each kind the board topic sends.
 */
const SERVER: CoreServerMessage[] = [
  { type: "reply", id: 1, ok: true, value: { seq: 3 } },
  { type: "reply", id: 2, ok: true, value: null },
  coreErrorReply(3, "unavailable", "the board stopped responding", "stopped", 2_000),
  {
    type: "event",
    topic: `board/${BOARD}`,
    seq: 1,
    name: "board.snapshot",
    data: {
      board: BOARD,
      seq: 0,
      blocks: [BLOCK],
      connectors: [{
        id: "c1",
        from: "n1",
        to: "n1",
        label: "",
        z: "W",
        fromAnchor: "auto",
        toAnchor: "auto",
      }],
      locks: [{
        block: "n1",
        kind: "editing",
        holder: { kind: "agent", name: "Bot", session: "s2" },
        expires: 1_700_000_000_000,
      }],
      presence: [{ kind: "person", name: "Ana", session: "s1", cursor: null, selection: [] }],
      session: "s1",
      results: [{ block: "n1", lines: [{ line: 0, text: "1,280", error: false }] }],
    },
  },
  {
    type: "event",
    topic: `board/${BOARD}`,
    seq: 2,
    name: "board.patch",
    data: {
      board: BOARD,
      seq: 3,
      blocks: [BLOCK],
      removed: ["n2"],
      connectors: [],
      disconnected: [],
    },
  },
  {
    type: "event",
    topic: `board/${BOARD}`,
    seq: 3,
    name: "board.locks",
    data: { board: BOARD, locks: [] },
  },
  { type: "event", topic: `vault/${BOARD}`, seq: 1, name: "vault.tree", data: { entries: [] } },
  {
    type: "event",
    topic: `activity/${BOARD}`,
    seq: 1,
    name: "activity.snapshot",
    data: { vault: BOARD, entries: [] },
  },
  {
    type: "event",
    topic: `activity/${BOARD}`,
    seq: 2,
    name: "activity.added",
    data: {
      entries: [{
        id: 1,
        board: BOARD,
        seq: 3,
        at: 1_700_000_000_000,
        author: { kind: "agent", name: "Planner" },
        thread: "t-1",
        note: "Lay out the plan",
        blocks: ["n1"],
        blockCount: 1,
        counts: {
          blocks: { added: 0, changed: 1, removed: 0 },
          connectors: { added: 0, changed: 0, removed: 0 },
        },
      }],
    },
  },
  {
    type: "event",
    topic: `thread/${THREAD}`,
    seq: 1,
    name: "thread.snapshot",
    data: { thread: THREAD, messages: [MESSAGE], more: false },
  },
  {
    type: "event",
    topic: `thread/${THREAD}`,
    seq: 2,
    name: "thread.message",
    data: { thread: THREAD, message: MESSAGE },
  },
];

Deno.test("core api: topics read into their kind and id and write back", () => {
  for (
    const topic of [
      "app",
      "agents",
      `vault/${BOARD}`,
      `board/${BOARD}`,
      `activity/${BOARD}`,
      "thread/t-1",
      "replay/r_1",
      "run/run-abc_123",
    ]
  ) {
    const parsed = parseTopic(topic);
    assert(parsed !== null, topic);
    assertEquals(topicName(parsed), topic);
    assert(new RegExp(topicPattern()).test(topic), topic);
  }
  assertEquals(TOPIC_KIND_NAMES.length, 9);
});

Deno.test("core api: anything else is not a topic", () => {
  // Kinds wrong in case, ids in the wrong form, and every kind of hostile text.
  const refused = [
    "",
    "board",
    "app/",
    "app/x",
    `board/${BOARD}/x`,
    `board/${BOARD.toLowerCase()}`,
    `board/${BOARD.slice(1)}I`,
    "board/",
    `Board/${BOARD}`,
    "thread/",
    `thread/${"x".repeat(65)}`,
    `thread/t${CYRILLIC_A}`,
    "x".repeat(MAX_TOPIC + 1),
    ...PROTOTYPE_WORDS,
    ...PROTOTYPE_WORDS.map((word) => `${word}/x`),
    ...PATH_ESCAPES.map((path) => `thread/${path}`),
    ...TEXT_EDGES.map((text) => `replay/${text}`),
  ];
  for (const topic of refused) {
    assertEquals(parseTopic(topic), null, topic.slice(0, 40));
    assertEquals(new RegExp(topicPattern()).test(topic), false, topic.slice(0, 40));
  }
  for (const value of [null, undefined, 7, ["app"], { kind: "app" }]) {
    assertEquals(parseTopic(value), null);
  }
});

Deno.test("core api: every client message reads back, its params read by its method", () => {
  for (const message of REQUESTS) {
    const read = readCoreClientMessage(message);
    assert(read.ok, JSON.stringify(read));
    const value = read.value;
    if (message.type === "request") {
      assert(value.type === "request");
      assertEquals(value.params, message.params);
    } else {
      assert(value.type !== "request");
      assertEquals(value.parsed, parseTopic(message.topic));
    }
  }
  assertEquals(
    new Set(REQUESTS.flatMap((message) => message.type === "request" ? [message.method] : [])).size,
    CORE_METHODS.size,
    "every method is covered",
  );
});

/**
 * `length` moves, one for each of as many blocks, as a drag sends them.
 */
function moveCalls(length: number) {
  return Array.from({ length }, (_, at) => ({
    command: "board.block.move",
    input: { id: `b${at}`, x: at, y: 0 },
  }));
}

Deno.test("core api: board.run carries three calls for each of 10,000 blocks (#1324)", () => {
  const run = (length: number) =>
    readCoreClientMessage({
      type: "request",
      id: 1,
      method: "board.run",
      params: { board: BOARD, commands: moveCalls(length), note: null },
    });
  // A drag of 501 blocks was refused whole before; a resize of 10,000 sends 30,000 calls.
  for (const length of [1, 500, 501, 10_000, MAX_RUN_OPERATIONS]) {
    assert(run(length).ok, String(length));
  }
  const over = run(MAX_RUN_OPERATIONS + 1);
  assertEquals(over.ok ? null : over.refusal.code, "invalid_message");
  assert(over.ok || over.refusal.message.includes(`at most ${MAX_RUN_OPERATIONS} items`));
});

Deno.test("core api: every message is plain data that survives JSON", () => {
  for (const message of [...REQUESTS, ...SERVER]) {
    assertEquals(JSON.parse(JSON.stringify(message)), message);
  }
  for (const message of SERVER) {
    const read = readCoreServerMessage(JSON.parse(JSON.stringify(message)));
    assert(read.ok, JSON.stringify(read));
    assertEquals(read.value, message);
  }
});

/**
 * Hostile `board.break` block lists, each paired with the code that must refuse it.
 */
function breakCases(): [unknown, string][] {
  const lists: unknown[] = [
    [],
    "n1",
    [""],
    ["n1", "n1"],
    [1],
    ["x".repeat(65)],
    Array.from({ length: 1_001 }, (_, index) => `b${index}`),
  ];
  return lists.map((blocks): [unknown, string] => [
    { type: "request", id: 1, method: "board.break", params: { board: BOARD, blocks } },
    "invalid_message",
  ]);
}

Deno.test("core api: hostile client messages are refused with a code, never thrown", () => {
  // Each case pairs a hostile message with the code it must be refused with.
  const request = { type: "request", id: 1, method: "board.open", params: { board: BOARD } };
  const cases: [unknown, string][] = [
    [null, "invalid_message"],
    ["request", "invalid_message"],
    [[], "invalid_message"],
    [{ type: "ping", id: 1 }, "invalid_message"],
    [{ ...request, extra: true }, "invalid_message"],
    [{ ...request, id: -1 }, "invalid_message"],
    [{ ...request, id: 1.5 }, "invalid_message"],
    [{ ...request, method: "Board.Open" }, "invalid_message"],
    [{ ...request, method: "board.nothing" }, "unknown_method"],
    [{ ...request, method: "__proto__.x" }, "invalid_message"],
    [{ ...request, method: "constructor.prototype" }, "unknown_method"],
    [{ ...request, params: { board: BOARD.toLowerCase() } }, "invalid_message"],
    [{ ...request, params: { board: BOARD, extra: 1 } }, "invalid_message"],
    [{ ...request, params: null }, "invalid_message"],
    [Object.assign(Object.create({ polluted: true }), request), "invalid_message"],
    [{
      type: "request",
      id: 1,
      method: "board.run",
      params: { board: BOARD, commands: [], note: null },
    }, "invalid_message"],
    [{
      type: "request",
      id: 1,
      method: "board.run",
      params: {
        board: BOARD,
        commands: Array.from(
          { length: MAX_RUN_OPERATIONS + 1 },
          () => ({ command: "board.block.move", input: {} }),
        ),
        note: null,
      },
    }, "invalid_message"],
    [
      { type: "request", id: 1, method: "board.history", params: { board: BOARD, step: "again" } },
      "invalid_message",
    ],
    ...breakCases(),
    ...["pause", "", 1, null].map((phase): [unknown, string] => [
      {
        type: "request",
        id: 1,
        method: "board.edit",
        params: { board: BOARD, block: "n1", phase },
      },
      "invalid_message",
    ]),
    ...[
      "",
      "a b",
      "x".repeat(65),
      `n1${CYRILLIC_A}`,
      "\u200bn1",
      ...PROTOTYPE_WORDS.map((word) => `${word}/`),
    ]
      .map((block): [unknown, string] => [
        {
          type: "request",
          id: 1,
          method: "board.edit",
          params: { board: BOARD, block, phase: "begin" },
        },
        "invalid_message",
      ]),
    [{
      type: "request",
      id: 1,
      method: "board.presence",
      params: { board: BOARD, cursor: { x: Number.NaN, y: 0 }, selection: [] },
    }, "invalid_message"],
    [{
      type: "request",
      id: 1,
      method: "solve.suggest",
      params: { board: BOARD, note: "n1", line: 0, text: "x".repeat(2_001), at: 0 },
    }, "invalid_message"],
    [{
      type: "request",
      id: 1,
      method: "solve.suggest",
      params: { board: BOARD, note: "__proto__", line: -1, text: "", at: 0 },
    }, "invalid_message"],
    [{
      type: "request",
      id: 1,
      method: "solve.tokens",
      params: { board: BOARD, note: "n1", lines: [{ line: 0, text: "x".repeat(2_001) }] },
    }, "invalid_message"],
    [{
      type: "request",
      id: 1,
      method: "solve.tokens",
      params: { board: BOARD, note: "n1", lines: [{ line: 0, text: "2", html: "<b>" }] },
    }, "invalid_message"],
    [{ type: "subscribe", id: 1, topic: "nowhere", after: null }, "unknown_topic"],
    [{ type: "subscribe", id: 1, topic: `board/${BOARD}`, after: -1 }, "invalid_message"],
    [{ type: "subscribe", id: 1, topic: `board/${BOARD}` }, "invalid_message"],
    [{ type: "unsubscribe", id: 1, topic: "__proto__" }, "unknown_topic"],
  ];
  for (const word of PROTOTYPE_WORDS) cases.push([{ ...request, [word]: 1 }, "invalid_message"]);
  for (const [message, code] of cases) {
    const read = readCoreClientMessage(message);
    assertEquals(
      read.ok ? "accepted" : read.refusal.code,
      code,
      JSON.stringify(message)?.slice(0, 80),
    );
  }
  const refused = readCoreClientMessage({ ...request, method: "board.nothing" });
  assertEquals(refused.ok ? null : refused.refusal.id, 1, "the refusal keeps the request id");
  for (const edge of NUMERIC_EDGES) {
    const read = readCoreClientMessage({ ...request, id: edge });
    assertEquals(read.ok, Number.isSafeInteger(edge) && edge >= 0, String(edge));
  }
});

Deno.test("core api: hostile server messages are refused, and unknown events are not guessed", () => {
  // Each case breaks one rule: a reply's shape, an event's name, topic, number or data.
  const patch = SERVER[4];
  assert(patch?.type === "event");
  const data = read(dictionary(unknownValue(), { max: 1_000 }), patch.data, "patch.data");
  const cases: unknown[] = [
    { type: "reply", id: 1, ok: "true", value: null },
    {
      type: "reply",
      id: 1,
      ok: false,
      error: { code: "teapot", message: "", problem: null, retryAfter: null },
    },
    {
      type: "reply",
      id: 1,
      ok: false,
      error: {
        code: "refused",
        message: "x".repeat(MAX_CORE_ERROR + 1),
        problem: null,
        retryAfter: null,
      },
    },
    {
      type: "reply",
      id: 1,
      ok: false,
      error: { code: "refused", message: "", problem: "Not A Problem", retryAfter: null },
    },
    { ...patch, name: "board.unknown" },
    { ...patch, topic: `vault/${BOARD}` },
    { ...patch, seq: 0 },
    { ...patch, data: { ...data, blocks: [{ ...BLOCK, kind: "script" }] } },
    { ...patch, data: { ...data, blocks: [{ ...BLOCK, w: 0 }] } },
    { ...patch, data: { ...data, blocks: [{ ...BLOCK, x: Number.POSITIVE_INFINITY }] } },
    { ...patch, data: { ...data, blocks: [{ ...BLOCK, text: "x".repeat(1_000_001) }] } },
    { ...patch, data: { ...data, removed: ["__proto__ "] } },
    { type: "event", topic: "app", seq: 1, name: "board.patch", data },
    { type: "pong" },
  ];
  for (const message of cases) {
    assertEquals(readCoreServerMessage(message).ok, false, JSON.stringify(message).slice(0, 80));
  }
});

Deno.test("core api: app.build carries only a build id, on the app topic", () => {
  const build = "A".repeat(43) + "=";
  const event = { type: "event", topic: "app", seq: 2, name: "app.build", data: { build } };
  assertEquals(readCoreServerMessage(event).ok, true);
  assert(PAGE_BUILD_PATTERN.test("abc+/".repeat(8) + "abc="));
  const hostile = [
    "",
    build.slice(1),
    build + "=",
    "A".repeat(44),
    "A".repeat(42) + "==",
    `${"A".repeat(42)}"=`,
    "<script>alert(1)</script>",
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const bad of hostile) {
    const read = readCoreServerMessage({ ...event, data: { build: bad } });
    assertEquals(read.ok, false, bad);
  }
  for (const data of [null, {}, { build: 7 }, { build, more: 1 }, [build]]) {
    assertEquals(readCoreServerMessage({ ...event, data }).ok, false, JSON.stringify(data));
  }
  assertEquals(readCoreServerMessage({ ...event, topic: `board/${BOARD}` }).ok, false);
});

Deno.test("core api: a refusal reply cuts its message and keeps its details", () => {
  const reply = coreErrorReply(9, "refused", "x".repeat(MAX_CORE_ERROR * 2));
  assert(!reply.ok);
  assertEquals(reply.error.message.length, MAX_CORE_ERROR);
  assertEquals([reply.error.problem, reply.error.retryAfter], [null, null]);
  assertEquals(CORE_ERROR_CODES.includes("not_served"), true);
});

Deno.test("core api: the JSON Schema document names every method, event and topic", () => {
  const document = coreApiDocument();
  // The document is plain JSON, so each part is read through a schema before it is compared.
  const methods = read(dictionary(unknownValue(), { max: 1_000 }), document["methods"], "methods");
  const events = read(
    dictionary(fieldsOf({ topic: text({ max: 200 }) }), { max: 1_000 }),
    document["events"],
    "events",
  );
  const topics = read(dictionary(unknownValue(), { max: 1_000 }), document["topics"], "topics");
  assertEquals(Object.keys(methods).sort(), [...CORE_METHODS.keys()].sort());
  assertEquals(Object.keys(events).sort(), [...CORE_EVENTS.keys()].sort());
  assertEquals(Object.keys(topics), [...TOPIC_KIND_NAMES]);
  for (const event of Object.values(events)) {
    assert(TOPIC_KIND_NAMES.some((name) => name === event.topic), event.topic);
  }
  const shape = fieldsOf({ properties: fieldsOf({ ok: unknownValue() }) });
  const definitions = read(dictionary(unknownValue(), { max: 1_000 }), document["$defs"], "$defs");
  const reply = read(
    fieldsOf({ oneOf: list(shape, { max: 100 }) }),
    definitions["reply"],
    "$defs.reply",
  );
  assertEquals(reply.oneOf.map((shape) => shape.properties.ok), [{ const: true }, {
    const: false,
  }]);
  assertEquals(JSON.parse(JSON.stringify(document)), document, "the document is plain JSON");
});

Deno.test("schema: a constant reads only itself, anything reads every value", () => {
  assertEquals(constant("request").read("request", "type"), "request");
  assertEquals(constant(true).read(true, "ok"), true);
  for (const value of ["Request", "request ", 1, null, true, { toString: () => "request" }]) {
    assertThrows(() => constant("request").read(value, "type"), InputError);
  }
  assertThrows(() => constant(true).read("true", "ok"), InputError, "must be true");
  assertEquals(constant(7, "seven").json, { const: 7, description: "seven" });
  const value = { nested: [1] };
  assertEquals(anything().read(value, "x"), value);
  assertEquals(anything().json, {});
  assertEquals(anything("later").json, { description: "later" });
});

Deno.test("core api: hostile: the envelope is read only from a plain object's own fields", () => {
  class Request {
    type = "request";
    id = 1;
    method = "app.state";
    params = {};
  }
  const inherited = Object.create({ type: "request", id: 1, method: "app.state", params: {} });
  const trap = new Proxy({}, {
    has() {
      throw new Error("trap");
    },
  });
  for (const value of [new Request(), inherited, trap, ["request"]]) {
    const read = readCoreClientMessage(value);
    assert(!read.ok);
    assertEquals(read.refusal.code, "invalid_message");
    // No id can be read from them, so the refusal names none.
    assertEquals(read.refusal.id, null);
  }
  // A reply whose `ok` is inherited or not a boolean is read as a refusal, and refused.
  assertEquals(readCoreServerMessage(Object.create({ type: "reply", ok: true })).ok, false);
  assertEquals(readCoreServerMessage({ type: "reply", id: 1, ok: 1, value: null }).ok, false);
});

Deno.test("core api: hostile: inherited names are never topic kinds", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(parseTopic(word), null, word);
    assertEquals(parseTopic(`${word}/${BOARD}`), null, word);
  }
  assertEquals([...TOPIC_KIND_NAMES], [
    "app",
    "agents",
    "vault",
    "board",
    "connections",
    "activity",
    "thread",
    "replay",
    "run",
  ]);
});

Deno.test("core api: hostile: the app's methods refuse what the page should never send", () => {
  const answer = {
    request: "approval-1",
    allow: true,
    reach: "board",
    board: null,
    project: null,
    remember: false,
  };
  // Each case breaks one field of an otherwise valid request.
  const refused: [string, unknown][] = [
    ["app.agent.answer", { ...answer, reach: "__proto__" }],
    ["app.agent.answer", { ...answer, reach: "everything" }],
    ["app.agent.answer", { ...answer, request: "a b" }],
    ["app.agent.answer", { ...answer, request: "x".repeat(65) }],
    ["app.agent.answer", { ...answer, allow: "yes" }],
    ["app.agent.answer", { ...answer, project: "../x" }],
    ["app.agent.answer", { ...answer, board: "constructor" }],
    ["app.folder.choose", { title: "   ", startIn: null }],
    ["app.folder.choose", { title: "x".repeat(MAX_DIALOG_TITLE + 1), startIn: null }],
    ["app.folder.choose", { title: "Choose", startIn: "x".repeat(MAX_START_FOLDER + 1) }],
    ["app.folder.choose", { title: "Choose" }],
    [
      "app.file.save",
      { title: "Export", startIn: null, fileName: "a.canvas", extension: "../exe", typeName: "x" },
    ],
    ["app.file.save", { title: "Export", startIn: null, fileName: " ", extension: "canvas" }],
    ["app.close.check", { close: true }],
    ["app.close.seen", JSON.parse('{"__proto__": {"polluted": true}}')],
    ["app.window.shown", {}],
    ["app.window.shown", { shown: "false" }],
    ["app.window.shown", { shown: 0 }],
    ["app.window.shown", { shown: true, minimized: true }],
    ["app.window.shown", JSON.parse('{"__proto__": {"polluted": true}, "shown": true}')],
  ];
  for (const [method, params] of refused) {
    const read = readCoreClientMessage({ type: "request", id: 1, method, params });
    assert(!read.ok, `${method} ${JSON.stringify(params)}`);
    assertEquals(read.refusal.code, "invalid_message");
  }
  assertEquals(Reflect.get(Object.prototype, "polluted"), undefined);
});

Deno.test("core api: the methods that change something are remembered, and reads are not", () => {
  const remembered = [...CORE_METHODS].filter(([, method]) => method.remembered).map(([name]) =>
    name
  ).sort();
  assertEquals(remembered, [
    "app.agent.answer",
    "app.close.seen",
    "app.file.save",
    "app.folder.choose",
    "board.break",
    "board.history",
    "board.run",
    "command.run",
    "replay.close",
    "replay.open",
    "thread.post",
  ]);
  for (
    const read of ["app.state", "app.close.check", "board.open", "board.presence", "board.sync"]
  ) {
    assertEquals(CORE_METHODS.get(read)?.remembered, false, read);
  }
});

Deno.test("approval request: reads what the core sends, at its limits", () => {
  const requests: ApprovalRequest[] = [
    { id: "a", name: "Research", status: "waiting" },
    { id: "0-Z", name: "", status: "expired" },
    { id: "a".repeat(64), name: "x".repeat(MAX_NAME), status: "waiting" },
    { id: "a", name: "Research", status: "waiting", wider: { has: "read", reason: null } },
    {
      id: "a",
      name: "Research",
      status: "waiting",
      wider: { has: "vault", reason: "x".repeat(MAX_ACCESS_REASON) },
    },
  ];
  for (const request of requests) assertEquals(read(APPROVAL_REQUEST, request), request);
});

Deno.test("approval request: refuses any other shape by its field", () => {
  // Each bad value is refused at the field that is wrong, never read as a request.
  const good = { id: "a", name: "Research", status: "waiting" };
  const cases: [unknown, string][] = [
    [{ ...good, id: "" }, "value.id"],
    [{ ...good, id: "a".repeat(65) }, "value.id"],
    [{ ...good, id: "__proto__" }, "value.id"],
    [{ ...good, id: `a${CYRILLIC_A}` }, "value.id"],
    [{ ...good, id: 7 }, "value.id"],
    [{ ...good, name: "x".repeat(MAX_NAME + 1) }, "value.name"],
    [{ ...good, status: "answered" }, "value.status"],
    [{ ...good, wider: { has: "everything", reason: null } }, "value.wider.has"],
    [{ ...good, wider: { has: "read" } }, "value.wider"],
    [
      { ...good, wider: { has: "read", reason: "x".repeat(MAX_ACCESS_REASON + 1) } },
      "value.wider.reason",
    ],
    [{ ...good, wider: undefined }, "value.wider"],
    [{ ...good, extra: true }, "value"],
    [{ id: "a", status: "waiting" }, "value"],
    [Object.create(good), "value"],
    [null, "value"],
  ];
  for (const [value, path] of cases) {
    const result = check(APPROVAL_REQUEST, value);
    assert(!result.ok, JSON.stringify(value));
    assertEquals(result.problem.path, path, JSON.stringify(value));
  }
  for (const word of PROTOTYPE_WORDS) {
    const result = check(APPROVAL_REQUEST, { ...good, name: word });
    assert(result.ok && result.value.name === word);
  }
});

Deno.test("core api: every method describes its reply, and the document carries it", () => {
  const document = coreApiDocument();
  const methods = read(
    dictionary(fieldsOf({ reply: unknownValue() }), { max: 1_000 }),
    document["methods"],
    "methods",
  );
  for (const [name, method] of CORE_METHODS) {
    assertEquals(methods[name]?.reply, method.reply.json, name);
  }
  const silent = [...CORE_METHODS].filter(([, method]) => check(method.reply, null).ok).map((
    [name],
  ) => name).sort();
  // A method answering null is one that only does something, or a dialog canceled.
  assertEquals(silent, [
    "app.agent.answer",
    "app.close.seen",
    "app.file.save",
    "app.folder.choose",
    "app.window.shown",
    "board.image.answer",
    "board.presence",
    "content.window.close",
    "replay.close",
    "replay.seek",
  ]);
});

Deno.test("write result: done with its change number, or refused with a code and a reason", () => {
  // The answers the core gives, done or refused, then shapes it never gives, each by its path.
  const history = { undo: 1, redo: 0 };
  for (
    const value of [
      { ok: true, seq: 4 },
      { ok: true, seq: null, history },
      { ok: true, seq: 5, history, created: ["b1", "b2"] },
      { ok: false, code: "newer_fragment", message: "Copied from a newer Notorious" },
      { ok: false, code: "locked", message: "Research holds n1", history },
      { ok: false, code: "invalid", message: "x".repeat(MAX_REFUSAL_MESSAGE) },
    ]
  ) {
    assertEquals(check(WRITE_RESULT, value).ok, true, JSON.stringify(value).slice(0, 60));
  }
  const refused: [unknown, string][] = [
    [{ ok: true }, "value"],
    [{ ok: true, seq: -1 }, "value.seq"],
    [{ ok: true, seq: 1.5 }, "value.seq"],
    [{ ok: false, code: "eval_failed", message: "" }, "value.code"],
    [{ ok: false, code: "invalid", message: "x".repeat(MAX_REFUSAL_MESSAGE + 1) }, "value.message"],
    [{ ok: "true", seq: 1 }, "value.ok"],
    [{ ok: true, seq: 1, extra: 1 }, "value"],
    [{ ok: true, seq: 1, created: ["a b"] }, "value.created[0]"],
    [{ ok: true, seq: 1, created: "b1" }, "value.created"],
  ];
  for (const [value, path] of refused) {
    const result = check(WRITE_RESULT, value);
    assert(!result.ok, path);
    assertEquals(result.problem.path, path, JSON.stringify(value).slice(0, 60));
  }
});

Deno.test("write result: hostile: prototype names and odd values are refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(check(WRITE_RESULT, { ok: false, code: word, message: "" }).ok, false, word);
      const named = JSON.parse(`{"ok": true, "seq": 1, "${word}": 1}`);
      assertEquals(check(WRITE_RESULT, named).ok, false, word);
    }
    for (const value of [...VALUE_EDGES, Object.create({ ok: true, seq: 1 })]) {
      assertEquals(check(WRITE_RESULT, value).ok, false);
    }
    for (const seq of NUMERIC_EDGES) {
      const whole = Number.isSafeInteger(seq) && seq >= 0;
      assertEquals(check(WRITE_RESULT, { ok: true, seq }).ok, whole, String(seq));
    }
  });
});

Deno.test("schema: nothing reads only null or a left out value", () => {
  const empty = nothing("Nothing");
  assertEquals(empty.read(null, "value"), null);
  assertEquals(empty.read(undefined, "value"), undefined);
  for (const value of [0, "", false, {}, [], Number.NaN, "null"]) {
    assertThrows(() => empty.read(value, "value"), InputError, "must be nothing");
  }
  assertEquals(empty.json["description"], "Nothing");
});

Deno.test("activity: activity.list reads its filters, and refuses them outside their bounds", () => {
  const params = {
    vault: BOARD,
    board: null,
    thread: "t-1",
    writer: "agent",
    name: null,
    before: 40,
    limit: 50,
  };
  const withParams = (fields: Record<string, unknown>) => ({
    type: "request",
    id: 1,
    method: "activity.list",
    params: { ...params, ...fields },
  });
  for (
    const fields of [{ limit: 1 }, { limit: MAX_ACTIVITY_PAGE }, { before: 0 }, { thread: null }]
  ) {
    assert(readCoreClientMessage(withParams(fields)).ok, JSON.stringify(fields));
  }
  const refused: Record<string, unknown>[] = [
    { limit: 0 },
    { limit: MAX_ACTIVITY_PAGE + 1 },
    { before: -1 },
    { before: Number.MAX_SAFE_INTEGER + 2 },
    { thread: "" },
    { thread: "a b" },
    { thread: "x".repeat(65) },
    { thread: "t\u200b1" },
    { thread: "<script>" },
    { writer: "admin" },
    { name: "x".repeat(MAX_NAME + 1) },
    { vault: "../vault" },
    { board: "constructor" },
    { extra: true },
  ];
  for (const fields of refused) {
    assert(!readCoreClientMessage(withParams(fields)).ok, JSON.stringify(fields));
  }
  // A thread id that names an inherited property is only text.
  for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word))) {
    assert(readCoreClientMessage(withParams({ thread: word })).ok, word);
  }
});

Deno.test("activity: an added entry is read whole, and anything past its limits is refused", () => {
  const added = SERVER.find((message) =>
    message.type === "event" && message.name === "activity.added"
  );
  assert(added !== undefined && added.type === "event");
  const [entry] = Reflect.get(Object(added.data), "entries");
  const withEntry = (fields: Record<string, unknown>) => ({
    ...added,
    data: { entries: [{ ...entry, ...fields }] },
  });
  const blocks = Array.from({ length: MAX_ACTIVITY_BLOCKS }, (_unused, index) => `n${index}`);
  assert(readCoreServerMessage(withEntry({ blocks, blockCount: 500 })).ok);
  assert(readCoreServerMessage(withEntry({ author: null, thread: null, note: null })).ok);
  // Markup in a note is text the page shows as text.
  assert(readCoreServerMessage(withEntry({ note: "<img src=x onerror=alert(1)>" })).ok);
  const none = { added: 0, changed: 0, removed: 0 };
  const refused: Record<string, unknown>[] = [
    { counts: undefined },
    { counts: { blocks: none } },
    { counts: { blocks: { added: 1, changed: 0 }, connectors: none } },
    { counts: { blocks: { ...none, added: -1 }, connectors: none } },
    { counts: { blocks: none, connectors: { ...none, removed: 0.5 } } },
    { counts: { blocks: { ...none, changed: "4" }, connectors: none } },
    { counts: { blocks: { ...none, moved: 1 }, connectors: none } },
    { blocks: [...blocks, "n-extra"] },
    { thread: "a b" },
    { id: -1 },
    { seq: 1.5 },
    { at: Number.NaN },
    { author: { kind: "admin", name: "x" } },
    { extra: true },
  ];
  for (const fields of refused) {
    assert(!readCoreServerMessage(withEntry(fields)).ok, JSON.stringify(fields));
  }
});

Deno.test("replay: the replay methods read their params, and refuse them outside their bounds", () => {
  const request = (method: string, params: Record<string, unknown>) => ({
    type: "request",
    id: 1,
    method,
    params,
  });
  const seek = (fields: Record<string, unknown>) =>
    request("replay.seek", { session: "r-1", at: { index: 0 }, ...fields });
  const timeline = (fields: Record<string, unknown>) =>
    request("replay.timeline", { session: "r-1", from: 0, limit: 10, author: null, ...fields });
  const accepted = [
    seek({ at: { index: -Number.MAX_SAFE_INTEGER } }),
    seek({ at: { time: 0 } }),
    seek({ full: false }),
    timeline({ limit: MAX_TIMELINE_PAGE }),
    timeline({ author: { kind: null, name: "Planner" } }),
    timeline({ thread: "t-agent_1" }),
    timeline({ thread: null }),
    timeline({ author: { kind: "agent", name: null }, thread: "t-1" }),
    request("replay.open", { board: BOARD }),
    request("replay.close", { session: "x".repeat(64) }),
  ];
  for (const message of accepted) {
    assert(readCoreClientMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
  const refused = [
    seek({ session: "" }),
    seek({ session: "x".repeat(65) }),
    seek({ session: "r 1" }),
    seek({ session: "r​1" }),
    seek({ session: "<script>" }),
    seek({ at: { index: 1.5 } }),
    seek({ at: { index: 1, time: 1 } }),
    seek({ at: { time: Number.NaN } }),
    seek({ at: null }),
    seek({ full: "yes" }),
    timeline({ limit: 0 }),
    timeline({ limit: MAX_TIMELINE_PAGE + 1 }),
    timeline({ from: -1 }),
    timeline({ author: { kind: null, name: null } }),
    timeline({ author: { kind: "admin", name: null } }),
    timeline({ thread: "" }),
    timeline({ thread: "a b" }),
    timeline({ thread: "<script>" }),
    timeline({ thread: "x".repeat(65) }),
    timeline({ thread: "t\u200b1" }),
    timeline({ thread: "t\u202e1" }),
    timeline({ thread: 1 }),
    timeline({ thread: ["t-1"] }),
    request("replay.open", { board: "../board" }),
    request("replay.open", { board: BOARD, extra: true }),
    request("replay.compare", { session: "r-1", from: { index: 0 } }),
  ];
  for (const message of refused) {
    assert(!readCoreClientMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
  // A session id that names an inherited property is only text, refused later as not open.
  for (const word of PROTOTYPE_WORDS.filter((word) => REPLAY_SESSION_PATTERN.test(word))) {
    assert(readCoreClientMessage(seek({ session: word })).ok, word);
  }
});

Deno.test("replay: the replay topic's events are read whole, and a frame past its limits is refused", () => {
  const event = (name: string, data: unknown) => ({
    type: "event",
    topic: "replay/r-1",
    seq: 1,
    name,
    data,
  });
  const frame = {
    session: "r-1",
    seq: 1,
    index: -1,
    time: 0,
    clamped: false,
    full: true,
    blocks: [BLOCK],
    removed: [],
    connectors: [],
    disconnected: [],
  };
  // Each of the topic's events in its form reads, then one field at a time is broken.
  assert(readCoreServerMessage(event("replay.frame", frame)).ok);
  assert(
    readCoreServerMessage(event("replay.snapshot", { session: "r-1", board: BOARD, changes: 3 }))
      .ok,
  );
  for (const reason of ["asked", "idle", "vault_closed", "worker_stopped"]) {
    assert(readCoreServerMessage(event("replay.closed", { session: "r-1", reason })).ok, reason);
  }
  const refused = [
    event("replay.frame", { ...frame, seq: 0 }),
    event("replay.frame", { ...frame, index: -2 }),
    event("replay.frame", { ...frame, id: 4 }),
    event("replay.frame", { ...frame, blocks: [{ ...BLOCK, kind: "script" }] }),
    event("replay.closed", { session: "r-1", reason: "crashed" }),
    event("replay.snapshot", { session: "r-1", board: BOARD }),
  ];
  for (const message of refused) {
    assert(!readCoreServerMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
});

Deno.test("thread messages: thread.post and thread.read read their params, and refuse the rest", () => {
  const withParams = (method: string, params: Record<string, unknown>) => ({
    type: "request",
    id: 1,
    method,
    params,
  });
  const post = { thread: THREAD, text: "Week one first", kind: "message" };
  const page = { thread: THREAD, before: null, limit: 50 };
  const accepted: [string, Record<string, unknown>][] = [
    ["thread.post", post],
    ["thread.post", { ...post, text: "x".repeat(MAX_THREAD_MESSAGE) }],
    ["thread.post", { ...post, text: "line one\nline two" }],
    ["thread.read", page],
    ["thread.read", { ...page, before: "01JB8Q00000000000000000MSG", limit: MAX_THREAD_PAGE }],
    ["thread.read", { ...page, limit: 1 }],
  ];
  for (const [method, params] of accepted) {
    assert(readCoreClientMessage(withParams(method, params)).ok, JSON.stringify(params));
  }
  // Text past its limit, a kind it has not, a thread id that is not a vault id, an author.
  const refused: [string, Record<string, unknown>][] = [
    ["thread.post", { ...post, text: "" }],
    ["thread.post", { ...post, text: "x".repeat(MAX_THREAD_MESSAGE + 1) }],
    ["thread.post", { ...post, kind: "system" }],
    ["thread.post", { ...post, thread: "t-planner" }],
    ["thread.post", { ...post, thread: "../../escape" }],
    ["thread.post", { ...post, author: { kind: "agent", name: "Scout" } }],
    ["thread.read", { ...page, limit: 0 }],
    ["thread.read", { ...page, limit: MAX_THREAD_PAGE + 1 }],
    ["thread.read", { ...page, limit: 1.5 }],
    ["thread.read", { ...page, before: "constructor" }],
    ["thread.read", { thread: THREAD }],
  ];
  for (const [method, params] of refused) {
    assert(!readCoreClientMessage(withParams(method, params)).ok, JSON.stringify(params));
  }
  assertEquals(CORE_METHODS.get("thread.read")?.remembered, false);
});

Deno.test("thread messages: the thread topic's events are read whole, and only on that topic", () => {
  // Each event reads on its own topic and on no other; then data out of its form is refused.
  const events = SERVER.filter((message) =>
    message.type === "event" && message.topic.startsWith("thread/")
  );
  assertEquals(events.length, 2);
  for (const event of events) {
    assert(readCoreServerMessage(event).ok, JSON.stringify(event).slice(0, 80));
    assertEquals(readCoreServerMessage({ ...event, topic: `board/${BOARD}` }).ok, false);
  }
  const posted = { type: "event", topic: `thread/${THREAD}`, seq: 2, name: "thread.message" };
  const refused: unknown[] = [
    { thread: THREAD },
    { thread: THREAD, message: { ...MESSAGE, text: "" } },
    { thread: THREAD, message: { ...MESSAGE, kind: "system" } },
    { thread: THREAD, message: { ...MESSAGE, author: "Sam" } },
    { thread: "a b", message: MESSAGE },
  ];
  for (const data of refused) {
    assertEquals(readCoreServerMessage({ ...posted, data }).ok, false, JSON.stringify(data));
  }
  const many = Array.from({ length: MAX_THREAD_PAGE + 1 }, () => MESSAGE);
  const snapshot = { ...posted, seq: 1, name: "thread.snapshot" };
  assertEquals(
    readCoreServerMessage({ ...snapshot, data: { thread: THREAD, messages: many, more: true } }).ok,
    false,
  );
  assert(THREAD_SNAPSHOT_PAGE <= MAX_THREAD_PAGE);
});

Deno.test("search: the query method reads its params, and refuses them outside their bounds", () => {
  const query = (fields: Record<string, unknown>) => ({
    type: "request",
    id: 1,
    method: "search.query",
    params: { query: "plan", limit: 20, ...fields },
  });
  // Queries at the edges of each param, markup and inherited names among them, then each param
  // past its bounds.
  const accepted = [
    query({}),
    query({ query: "" }),
    query({ query: "q".repeat(MAX_SEARCH_QUERY) }),
    query({ limit: MAX_SEARCH_HITS }),
    query({ kinds: null, boards: null }),
    query({ kinds: ["note", "connector"], boards: [] }),
    query({ query: "<script>alert(1)</script>" }),
    query({ query: "__proto__" }),
  ];
  for (const message of accepted) {
    assert(readCoreClientMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
  const refused = [
    query({ query: "q".repeat(MAX_SEARCH_QUERY + 1) }),
    query({ query: "a\uD800" }),
    query({ limit: 0 }),
    query({ limit: MAX_SEARCH_HITS + 1 }),
    query({ limit: 2.5 }),
    query({ kinds: ["Note"] }),
    query({ kinds: Array.from({ length: 65 }, () => "note") }),
    query({ boards: ["../board"] }),
    query({ boards: "all" }),
    query({ extra: true }),
    { type: "request", id: 1, method: "search.query", params: { query: "plan" } },
  ];
  for (const message of refused) {
    assert(!readCoreClientMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
});

Deno.test("board.sync: answers how many other devices there are and the messages none holds", () => {
  const reply = CORE_METHODS.get("board.sync")?.reply;
  const params = CORE_METHODS.get("board.sync")?.params;
  if (reply === undefined || params === undefined) throw new Error("board.sync is not described");
  assertEquals(check(reply, { others: 0, unsynced: [] }).ok, true);
  assertEquals(check(reply, { others: 2, unsynced: ["t1/m1"] }).ok, true);
  for (
    const hostile of [
      { others: -1, unsynced: [] },
      { others: 1.5, unsynced: [] },
      { others: 1, unsynced: ["x".repeat(101)] },
      { others: 1, unsynced: Array.from({ length: 10_001 }, () => "t/m") },
      { others: 1 },
      null,
    ]
  ) assertEquals(check(reply, hostile).ok, false, JSON.stringify(hostile).slice(0, 60));
  assertEquals(check(params, { board: "01ARZ3NDEKTSV4RRFFQ69G5FAV" }).ok, true);
  assertEquals(check(params, { board: "../escape" }).ok, false);
});

Deno.test("core api: every method and event has its words, and nothing describes what is not there", async () => {
  const { CORE_EVENT_DESCRIPTIONS, CORE_METHOD_DESCRIPTIONS } = await import(
    "../src/coreApiDescriptions.ts"
  );
  assertEquals(Object.keys(CORE_METHOD_DESCRIPTIONS).sort(), [...CORE_METHODS.keys()].sort());
  assertEquals(Object.keys(CORE_EVENT_DESCRIPTIONS).sort(), [...CORE_EVENTS.keys()].sort());
  const words = [
    ...Object.values(CORE_METHOD_DESCRIPTIONS),
    ...Object.values(CORE_EVENT_DESCRIPTIONS),
  ];
  for (const sentence of words) assert(sentence.trim() !== "" && sentence.length <= 400, sentence);
  const methods = coreApiDocument()["methods"];
  assert(typeof methods === "object" && methods !== null);
  const appState: unknown = Reflect.get(methods, "app.state");
  assert(typeof appState === "object" && appState !== null);
  assertEquals(Reflect.get(appState, "description"), CORE_METHOD_DESCRIPTIONS["app.state"]);
});

Deno.test("core api: hostile: a prototype word is no method or event with words", async () => {
  const { CORE_EVENT_DESCRIPTIONS, CORE_METHOD_DESCRIPTIONS } = await import(
    "../src/coreApiDescriptions.ts"
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Object.hasOwn(CORE_METHOD_DESCRIPTIONS, word), false, word);
    assertEquals(Object.hasOwn(CORE_EVENT_DESCRIPTIONS, word), false, word);
  }
});

Deno.test("search: the describe method reads its params, and refuses them outside their bounds", () => {
  const describe = (fields: Record<string, unknown>) => ({
    type: "request",
    id: 1,
    method: "search.describe",
    params: { hits: [{ board: BOARD, id: "n1" }], words: ["plan"], ...fields },
  });
  const accepted = [
    describe({}),
    describe({ words: [] }),
    describe({
      hits: Array.from({ length: MAX_SEARCH_DESCRIBED }, () => ({ board: BOARD, id: "n" })),
    }),
    // An inherited name is an id like any other: it names no block and answers nothing.
    describe({ hits: [{ board: BOARD, id: "__proto__" }] }),
  ];
  for (const message of accepted) {
    assert(readCoreClientMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
  const refused = [
    describe({ hits: [] }),
    describe({
      hits: Array.from({ length: MAX_SEARCH_DESCRIBED + 1 }, () => ({ board: BOARD, id: "n" })),
    }),
    describe({ hits: [{ board: "../x", id: "n1" }] }),
    describe({ hits: [{ board: BOARD, id: "a b" }] }),
    describe({ hits: [{ board: BOARD, id: "n1", extra: 1 }] }),
    describe({ words: "plan" }),
    describe({ words: Array.from({ length: 1_025 }, () => "w") }),
    describe({ extra: true }),
  ];
  for (const message of refused) {
    assert(!readCoreClientMessage(message).ok, JSON.stringify(message).slice(0, 80));
  }
});

Deno.test("core errors: facts are numbers from zero up under plain names, and nothing else reads (#2991)", () => {
  // A refusal reply as the core sends it, carrying whatever facts the test gives.
  const refusal = (facts: unknown) => ({
    type: "reply",
    id: 1,
    ok: false,
    error: { code: "refused", message: "full", problem: "no_space", retryAfter: null, facts },
  });
  const ok = CORE_SERVER_SCHEMAS.refused.read(refusal({ needed: 10, free: 4.5 }), "reply");
  assertEquals(ok.error.facts, { needed: 10, free: 4.5 });
  const without = {
    type: "reply",
    id: 1,
    ok: false,
    error: { code: "refused", message: "x", problem: null, retryAfter: null },
  };
  assertEquals(CORE_SERVER_SCHEMAS.refused.read(without, "reply").error.facts, undefined);
  // Each of these is refused by the schema, never half read.
  const hostile: unknown[] = [
    { needed: "240" },
    { needed: { deep: 1 } },
    { needed: Number.NaN },
    { needed: Number.POSITIVE_INFINITY },
    { needed: -1 },
    { needed: Number.MAX_SAFE_INTEGER + 2 },
    { constructor: 1 },
    JSON.parse('{"__proto__": 1}'),
    { "has space": 1 },
    { "": 1 },
    Object.fromEntries(Array.from({ length: 9 }, (_value, at) => [`n${at}`, at])),
    [1, 2],
    "needed",
    null,
  ];
  for (const facts of hostile) {
    assertThrows(() => CORE_SERVER_SCHEMAS.refused.read(refusal(facts), "reply"), InputError);
  }
});

Deno.test("core errors: coreErrorReply carries facts only when there are some, and factsOfContext keeps safe numbers", () => {
  const plain = coreErrorReply(1, "refused", "x", null);
  assertEquals(Object.hasOwn(Object(Reflect.get(plain, "error")), "facts"), false);
  const withFacts = coreErrorReply(1, "refused", "x", "no_space", null, { needed: 1 });
  assertEquals(Reflect.get(Object(Reflect.get(withFacts, "error")), "facts"), { needed: 1 });
  assertEquals(
    factsOfContext({ one: 1, two: "2", three: -3, four: Number.NaN, five: { six: 1 } }),
    {
      one: 1,
    },
  );
  assertEquals(factsOfContext({}), {});
});
