import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { ValidationError } from "@notorious/validation";
import {
  type BoardOperation,
  clientMessageId,
  COLLABORATION_PROTOCOL_VERSION,
  editGroup,
  isWellFormedRefusal,
  MAX_LOCK_BLOCKS,
  MAX_OPERATION_TEXT,
  MAX_OPERATIONS,
  MAX_RUN_OPERATIONS,
  parseClientMessage,
  readBoardOperation,
  refusal,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const writer = { kind: "agent", name: "Research agent" };

function ok(value: unknown) {
  const parsed = parseClientMessage(value);
  assert(parsed.ok, parsed.ok ? "" : `${parsed.code}: ${parsed.message}`);
  return parsed.value;
}

/**
 * A short description of a value for a failure message, even one JSON cannot write.
 */
function describe(value: unknown): string {
  try {
    return String(JSON.stringify(value)).slice(0, 120);
  } catch {
    return typeof value;
  }
}

function refused(value: unknown, code?: string): string {
  const parsed = parseClientMessage(value);
  if (parsed.ok) throw new Error(`accepted ${describe(value)}`);
  if (code !== undefined) assertEquals(parsed.code, code, parsed.message);
  assert(parsed.message.length > 0);
  return parsed.message;
}

const command = (operations: unknown, extra: Record<string, unknown> = {}) => ({
  type: "command",
  id: 4,
  board: BOARD,
  operations,
  note: null,
  ...extra,
});

Deno.test("collab: every client message reads back as itself", () => {
  const messages = [
    { type: "hello", id: 1, protocol: COLLABORATION_PROTOCOL_VERSION, writer },
    { type: "subscribe", id: 2, board: BOARD },
    { type: "unsubscribe", id: 3, board: BOARD },
    command([{ action: "move", id: "a", x: 1, y: -2 }], { note: "tidy" }),
    { type: "lock", id: 5, board: BOARD, blocks: ["a", "b"], kind: "held" },
    { type: "unlock", id: 6, board: BOARD, blocks: [] },
    { type: "break", id: 7, board: BOARD, blocks: ["a"] },
    { type: "edit", id: 13, board: BOARD, block: "a", phase: "begin" },
    { type: "edit", id: 14, board: BOARD, block: "a", phase: "end" },
    { type: "read", id: 8, board: BOARD, blocks: null },
    { type: "read", id: 9, board: BOARD, blocks: ["a"] },
    { type: "read", id: 12, board: BOARD, blocks: ["a"], contents: true },
    { type: "renew", id: 10 },
    // The registered commands, and undo and redo.
    {
      type: "run",
      id: 11,
      board: BOARD,
      commands: [{ command: "board.block.move", input: { id: "a", x: 1, y: 2 } }],
      note: null,
    },
    { type: "run", id: 12, board: BOARD, commands: [{ command: "a.b", input: null }], note: "n" },
    { type: "history", id: 13, board: BOARD, step: "undo" },
    { type: "history", id: 14, board: BOARD, step: "redo" },
    { type: "presence", board: BOARD, cursor: { x: 1, y: 2 }, selection: ["a"] },
    { type: "presence", board: BOARD, cursor: null, selection: [] },
  ];
  for (const message of messages) assertEquals<unknown>(ok(message), message);
});

Deno.test("collab: every edit reads back as itself, with its optional fields", () => {
  // One of each edit, plus the largest and smallest values and every optional field, so a
  // reader that drops or reshapes a field shows up as a difference.
  const operations: BoardOperation[] = [
    { action: "add", block: { id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1 } },
    {
      action: "add",
      block: {
        id: "f",
        kind: "frame",
        x: -1e9,
        y: 1e9,
        w: 1e6,
        h: 1,
        title: "T",
        text: "x",
        parent: "g",
        collapsed: true,
      },
    },
    { action: "resize", id: "a", w: 2, h: 3 },
    { action: "title", id: "a", title: "" },
    { action: "collapse", id: "a", collapsed: false },
    { action: "parent", id: "a", parent: null },
    { action: "parent", id: "a", parent: "f" },
    { action: "insert", id: "a", at: 0, text: "hello" },
    { action: "delete", id: "a", at: 1, length: 2 },
    { action: "remove", id: "a" },
    { action: "connect", id: "c", from: "a", to: "f" },
    { action: "connect", id: "c", from: "a", to: "f", label: "because" },
    { action: "disconnect", id: "c" },
  ];
  for (const operation of operations) assertEquals(readBoardOperation(operation), operation);
  assertEquals<unknown>(ok(command(operations)), command(operations));
});

Deno.test("collab: -0 reads as 0, so replicas never disagree on a sign", () => {
  const parsed = readBoardOperation({ action: "move", id: "a", x: -0, y: -0 });
  assert(parsed.action === "move" && Object.is(parsed.x, 0) && Object.is(parsed.y, 0));
});

Deno.test("collab: a message must say hello in this protocol, as a person or an agent", () => {
  // Every other version is refused, older and newer.
  for (let protocol = 1; protocol <= COLLABORATION_PROTOCOL_VERSION + 1; protocol++) {
    if (protocol !== COLLABORATION_PROTOCOL_VERSION) {
      refused({ type: "hello", id: 1, protocol, writer }, "version");
    }
  }
  refused({ type: "hello", id: 1, protocol: "1", writer }, "version");
  for (
    const bad of [
      { kind: "robot", name: "x" },
      { kind: "agent", name: "" },
      { kind: "agent", name: "   " },
      { kind: "agent", name: "x".repeat(81) },
      { kind: "agent", name: "Agent‮evil" },
      { kind: "agent", name: "a\u0000b" },
      { kind: "agent", name: "a", extra: 1 },
      { kind: "agent" },
      null,
      "agent",
    ]
  ) {
    refused({ type: "hello", id: 1, protocol: COLLABORATION_PROTOCOL_VERSION, writer: bad });
  }
});

Deno.test("collab: hostile shapes are refused by name, never thrown", () => {
  for (const value of [...VALUE_EDGES, ...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const parsed = parseClientMessage(value);
    assert(!parsed.ok);
  }
  refused({ type: "nope", id: 1 }, "invalid");
  refused({ type: "renew", id: 1, extra: true });
  refused({ type: "renew" });
  // Objects that are not plain: an own __proto__ key, an inherited field and a class instance.
  refused(JSON.parse('{"type":"renew","id":1,"__proto__":{"admin":true}}'));
  refused(Object.assign(Object.create({ inherited: 1 }), { type: "renew", id: 1 }));
  refused(
    new (class {
      type = "renew";
      id = 1;
    })(),
  );
  const throwing = {
    type: "renew",
    get id(): number {
      throw new Error("boom");
    },
  };
  const parsed = parseClientMessage(throwing);
  assert(!parsed.ok);
  const proxy = new Proxy({}, {
    ownKeys() {
      throw new Error("trap");
    },
    has: () => true,
    get: () => "renew",
  });
  assert(!parseClientMessage(proxy).ok);
});

Deno.test("collab: ids, numbers and text are checked at every edge", () => {
  for (const id of ["", "a b", "a/b", "x".repeat(65), "а", "a​b", "..", 7, null]) {
    refused(command([{ action: "remove", id }]));
  }
  for (const edge of NUMERIC_EDGES) {
    const finite = Number.isFinite(edge) && Math.abs(edge) <= 1e9;
    const parsed = parseClientMessage(command([{ action: "move", id: "a", x: edge, y: 0 }]));
    assertEquals(parsed.ok, finite, `x = ${edge}`);
  }
  // Each edit's own limits: sizes, text positions, text length, block kinds and fields.
  refused(command([{ action: "resize", id: "a", w: 0, h: 1 }]));
  refused(command([{ action: "resize", id: "a", w: 1e6 + 1, h: 1 }]));
  refused(command([{ action: "insert", id: "a", at: 0.5, text: "x" }]));
  refused(command([{ action: "insert", id: "a", at: -1, text: "x" }]));
  refused(command([{ action: "insert", id: "a", at: 0, text: "\uD800" }]));
  refused(
    command([{ action: "insert", id: "a", at: 0, text: "x".repeat(MAX_OPERATION_TEXT + 1) }]),
    "too_large",
  );
  refused(command([{ action: "title", id: "a", title: "x".repeat(501) }]), "too_large");
  refused(command([{ action: "delete", id: "a", at: 0, length: 1.5 }]));
  refused(command([{ action: "add", block: { id: "a", kind: "video", x: 0, y: 0, w: 1, h: 1 } }]));
  refused(command([{ action: "add", block: { id: "a", kind: "note", x: 0, y: 0, w: 1 } }]));
  refused(
    command([{ action: "add", block: { id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1, z: 1 } }]),
  );
  // No edit names a vote count: the server writes it when a vote ends (#1010).
  refused(
    command([{
      action: "add",
      block: { id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1, votes: 3 },
    }]),
  );
  refused(command([{ action: "collapse", id: "a", collapsed: "yes" }]));
  refused(command([{ action: "eval", id: "a" }]));
  refused(command([{ action: "__proto__" }]));
});

Deno.test("collab: lists are bounded, plain and free of repeats", () => {
  refused(command([]));
  refused(command("operations"));
  const many = Array.from({ length: MAX_OPERATIONS + 1 }, () => ({ action: "remove", id: "a" }));
  refused(command(many), "too_large");
  assert(parseClientMessage(command(many.slice(0, MAX_OPERATIONS))).ok);
  const blocks = Array.from({ length: MAX_LOCK_BLOCKS + 1 }, (_, i) => `b${i}`);
  refused({ type: "lock", id: 1, board: BOARD, blocks, kind: "held" }, "too_large");
  refused({ type: "lock", id: 1, board: BOARD, blocks: [], kind: "held" });
  refused({ type: "lock", id: 1, board: BOARD, blocks: ["a", "a"], kind: "held" });
  refused({ type: "lock", id: 1, board: BOARD, blocks: ["a"], kind: "forever" });
  const sparse = ["a"];
  sparse[3] = "b";
  refused({ type: "unlock", id: 1, board: BOARD, blocks: sparse });
  const decorated = Object.assign(["a"], { extra: 1 });
  refused({ type: "unlock", id: 1, board: BOARD, blocks: decorated });
});

Deno.test("collab: board ids are the vault's, and request ids whole and safe", () => {
  for (
    const board of [
      "",
      "x",
      "01JB8Q00000000000000000BR",
      "01JB8Q00000000000000000BRDX",
      "01jb8q00000000000000000brd",
      "01JB8Q0000000000000000OBRD",
    ]
  ) {
    refused({ type: "subscribe", id: 1, board });
  }
  for (const id of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "1", null, NaN]) {
    refused({ type: "subscribe", id, board: BOARD });
  }
  // The id is read even from a message that is refused, so the refusal can name its request.
  assertEquals(clientMessageId({ type: "x", id: 9 }), 9);
  assertEquals(clientMessageId({ type: "x", id: -1 }), null);
  assertEquals(clientMessageId("hello"), null);
  assertEquals(
    clientMessageId({
      get id(): number {
        throw new Error("boom");
      },
    }),
    null,
  );
});

Deno.test("collab: refusals are well formed, and malformed ones are caught", () => {
  const now = 1_000;
  const lock = {
    block: "a",
    kind: "held" as const,
    holder: { kind: "agent" as const, name: "Agent 1", session: "s2" },
    expires: now + 30_000,
  };
  assert(isWellFormedRefusal(refusal(1, "locked", "Agent 1 has a locked", [lock]), now));
  assert(isWellFormedRefusal(refusal(1, "rate_limited", "wait", [], 10), now));
  assert(isWellFormedRefusal(refusal(null, "invalid", "bad"), now));
  assert(!isWellFormedRefusal(refusal(1, "locked", "no holder named"), now));
  assert(!isWellFormedRefusal(refusal(1, "locked", "x", [{ ...lock, expires: now - 10 }]), now));
  assert(
    !isWellFormedRefusal(
      refusal(1, "locked", "x", [{ ...lock, holder: { ...lock.holder, session: "x" } }]),
      now,
    ),
  );
  assert(!isWellFormedRefusal(refusal(1, "invalid", " "), now));
  assert(!isWellFormedRefusal(refusal(1, "rate_limited", "wait"), now));
  const oops = { ...refusal(1, "invalid", "x"), code: "oops" };
  assert(!Reflect.apply(isWellFormedRefusal, undefined, [oops, now]));
  assertEquals(refusal(1, "invalid", "x".repeat(5_000)).message.length, 2_000);
});

Deno.test("collab: a run names commands by their form and carries any input", () => {
  const run = (commands: unknown, extra: Record<string, unknown> = {}) => ({
    type: "run",
    id: 1,
    board: BOARD,
    commands,
    note: null,
    ...extra,
  });
  const call = (command: unknown, input: unknown = {}) => ({ command, input });
  // The input is left for the server to read against the command's schema.
  const input = { nested: [1, { deep: true }], text: "<script>" };
  const parsed = ok(run([call("board.block.add", input)]));
  assert(parsed.type === "run");
  assertEquals(parsed.commands, [call("board.block.add", input)]);
  refused(run([]), "invalid");
  // A run carries three calls for each block of a 10,000-block selection (#1324): a resize moves,
  // sizes and restyles each. One more is too large.
  const many = (length: number) => run(Array.from({ length }, () => call("board.block.move")));
  assertEquals(MAX_RUN_OPERATIONS, 30_000);
  assert(parseClientMessage(many(MAX_OPERATIONS + 1)).ok);
  assert(parseClientMessage(many(10_000)).ok);
  assert(parseClientMessage(many(MAX_RUN_OPERATIONS)).ok);
  refused(many(MAX_RUN_OPERATIONS + 1), "too_large");
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "board", "Board.Block", "a..b", "a.b."]) {
    refused(run([call(name)]), undefined);
  }
  refused(run([call(`a.${"b".repeat(64)}`)]), "too_large");
  refused(run([{ command: "a.b" }]), "invalid");
  refused(run([{ command: "a.b", input: 1, extra: 2 }]), "invalid");
  refused(run([call("a.b")], { note: "x".repeat(501) }), "too_large");
  refused(run([call("a.b")], { commands: undefined }), "invalid");
});

Deno.test("collab: a run's plannedAt is a change number or left out (ADR-0172)", () => {
  const run = (plannedAt: unknown) => ({
    type: "run",
    id: 1,
    board: BOARD,
    commands: [{ command: "a.b", input: null }],
    note: null,
    plannedAt,
  });
  for (const plannedAt of [0, 1, 2 ** 53 - 1]) {
    const parsed = ok(run(plannedAt));
    assert(parsed.type === "run");
    assertEquals(parsed.plannedAt, plannedAt);
  }
  for (const plannedAt of [-1, 0.5, 2 ** 53, Number.NaN, Infinity, "1", null, {}]) {
    refused(run(plannedAt), undefined);
  }
});

Deno.test("collab: history steps only undo or redo", () => {
  for (const step of ["undo", "redo"]) {
    ok({ type: "history", id: 1, board: BOARD, step });
  }
  for (const step of [...PROTOTYPE_WORDS, ...VALUE_EDGES, "Undo", "undo ", "back"]) {
    refused({ type: "history", id: 1, board: BOARD, step }, "invalid");
  }
  refused({ type: "history", id: 1, board: BOARD }, "invalid");
});

Deno.test("collab: a refusal names the field at fault by its path", () => {
  assertEquals(
    refused(command([{ action: "move", id: "a", x: "1", y: 0 }])),
    "command.operations[0].x: must be a number",
  );
  assertEquals(
    refused({ type: "lock", id: 1, board: BOARD, blocks: ["a", "a"], kind: "held" }),
    "lock.blocks: names a value twice",
  );
  assertEquals(
    refused(
      command([{ action: "add", block: { id: "a", kind: "video", x: 0, y: 0, w: 1, h: 1 } }]),
    ),
    "command.operations[0].block.kind: a block is a note, a sticky, a frame, a boardLink, a shape, " +
      "a textBlock, a stroke, an image, a group, a linkCard, a stamp, a table or a mermaid",
  );
});

Deno.test("collab: a size limit is too_large and every other problem invalid", () => {
  refused({ type: "subscribe", id: 1, board: "x".repeat(27) }, "too_large");
  refused({ type: "subscribe", id: 1, board: "x" }, "invalid");
  refused(command([{ action: "move", id: "a".repeat(65), x: 0, y: 0 }]), "too_large");
  refused(command([{ action: "move", id: "a", x: 1e9 + 1, y: 0 }]), "invalid");
  const run = { type: "run", id: 1, board: BOARD, commands: [], note: null, group: "g".repeat(65) };
  refused(run, "invalid");
});

Deno.test("collab: hostile: a message type that names an inherited field is unknown", async () => {
  await expectPrototypeUntouched(() => {
    for (const type of PROTOTYPE_WORDS) {
      const message = refused({ type, id: 1 }, "invalid");
      assert(message.startsWith("unknown message type"), message);
    }
  });
  // A type of any length is quoted only in part, so a refusal never carries the whole input.
  const long = refused({ type: "x".repeat(50_000), id: 1 }, "invalid");
  assert(long.length < 80, long);
  refused({ type: "x".repeat(100_001), id: 1 }, "invalid");
  refused({ type: 1, id: 1 }, "invalid");
});

Deno.test("collab: hello reads the version first, then trims the name", () => {
  // A client in another version is told so, even when the rest of its hello is wrong too.
  refused({ type: "hello", id: "x", protocol: 99, writer: null }, "version");
  const hello = ok({
    type: "hello",
    id: 1,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "person", name: "  Ada  " },
  });
  assert(hello.type === "hello");
  assertEquals(hello.writer.name, "Ada");
  // A missing protocol is an invalid hello, not another version.
  refused({ type: "hello", id: 1, writer }, "invalid");
});

Deno.test("collab: hostile: a name never carries hidden or direction characters", () => {
  const hidden = [
    "\u200b",
    "\u200d",
    "\u200e",
    "\u202a",
    "\u202e",
    "\u2066",
    "\u2069",
    "\ufeff",
    "\u007f",
    "\t",
    "\n",
    // Invisible formatting, C1 controls and a tag character (#831).
    "\u00ad",
    "\u0085",
    "\u2060",
    "\u{e0041}",
  ];
  for (const character of hidden) {
    const name = `Agent${character}1`;
    const message = refused(
      {
        type: "hello",
        id: 1,
        protocol: COLLABORATION_PROTOCOL_VERSION,
        writer: { kind: "agent", name },
      },
      "invalid",
    );
    assertEquals(message, "hello.writer.name: holds a control or direction-override character");
  }
  // Look-alike letters and emoji are visible, so they are names like any other.
  for (const name of ["Аgent", "エージェント", "<script>alert(1)</script>"]) {
    ok({
      type: "hello",
      id: 1,
      protocol: COLLABORATION_PROTOCOL_VERSION,
      writer: { kind: "agent", name },
    });
  }
});

Deno.test("collab: an edit or a group read alone throws a ValidationError naming it", () => {
  assertEquals(readBoardOperation({ action: "remove", id: "a" }), { action: "remove", id: "a" });
  const edit = assertThrows(() => readBoardOperation({ action: "remove" }), ValidationError);
  assertEquals(edit.message, 'edit: missing field "id"');
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS]) {
    assertThrows(() => readBoardOperation(value), ValidationError);
  }
  assertEquals(editGroup("s-1a2b"), "s-1a2b");
  for (const value of ["", "a b", "g".repeat(65), "a_b", "__proto__", 7, null]) {
    const error = assertThrows(() => editGroup(value), ValidationError);
    assertEquals(error.path, "group");
  }
});
