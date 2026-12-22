/**
 * @module
 *
 * Tests of reading the collaboration server's messages: every kind is read, a message the server
 * got wrong is refused by the field at fault, the limits hold at their edges, and nothing
 * inherited or smuggled is read.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { inProcessPair, MAX_PRESENCE, readServerMessage, type ServerMessage } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "agent", name: "Research", session: "s3" };
const LOCK = { block: "b1", kind: "held", holder: PEER, expires: 1_759_800_000_000 };
const BLOCK = {
  id: "b1",
  kind: "note",
  x: -12.5,
  y: 40,
  w: 200,
  h: 100,
  title: "Plan",
  text: "Line",
  parent: null,
  collapsed: false,
  z: "V",
  locked: false,
  lockedBy: null,
  style: {},
};

/**
 * One well formed message of every kind the server sends.
 */
const MESSAGES: Record<string, unknown>[] = [
  { type: "welcome", id: 1, peer: PEER },
  {
    type: "subscribed",
    id: 2,
    board: BOARD,
    seq: 0,
    state: new Uint8Array([1, 2]),
    locks: [LOCK],
    presence: [{ ...PEER, cursor: { x: 1, y: 2 }, selection: ["b1"] }],
  },
  { type: "done", id: 3, seq: null },
  { type: "done", id: 6, seq: 11, history: { undo: 2, redo: 0 } },
  {
    type: "refused",
    id: null,
    code: "locked",
    message: "b1 is locked",
    locks: [LOCK],
    retryAfter: null,
  },
  {
    type: "refused",
    id: 7,
    code: "invalid",
    message: "nothing to undo",
    locks: [],
    retryAfter: null,
    history: { undo: 0, redo: 1 },
  },
  {
    type: "blocks",
    id: 4,
    board: BOARD,
    seq: 9,
    blocks: [BLOCK],
    connectors: [{
      id: "c1",
      from: "b1",
      to: "b2",
      label: "",
      z: "",
      fromAnchor: "auto",
      toAnchor: "auto",
    }],
  },
  {
    type: "changes",
    board: BOARD,
    seq: 10,
    update: new Uint8Array(0),
    commits: [{ session: "s3", id: 5, seq: 10, blocks: ["b1"], note: "tidy" }],
  },
  {
    type: "changes",
    board: BOARD,
    seq: 11,
    update: new Uint8Array(0),
    commits: [{ session: "s3", id: 6, seq: 11, blocks: [], note: null, comments: true }],
  },
  {
    type: "mentioned",
    board: BOARD,
    thread: "t1",
    message: "m1",
    author: { kind: "person", name: "Sam" },
    text: "@Research please look",
    at: 1_759_800_000_000,
  },
  { type: "locks", board: BOARD, set: [LOCK], released: ["b2"] },
  { type: "presence", board: BOARD, presence: [] },
  { type: "done", id: 8, seq: 12, history: { undo: 3, redo: 0 }, created: ["b1", "b2"] },
  {
    type: "refused",
    id: 9,
    code: "newer_fragment",
    message: "Copied from a newer Notorious; update to paste this.",
    locks: [],
    retryAfter: null,
  },
];

/**
 * A well formed `mentioned` message.
 */
const MENTION = MESSAGES.find((message) => message["type"] === "mentioned") ?? {};

/**
 * The refusal `readServerMessage` gives `value`, or "ok".
 */
function refusal(value: unknown): string {
  const read = readServerMessage(value);
  return read.ok ? "ok" : `${read.problem.path}: ${read.problem.message}`;
}

Deno.test("server messages: every kind the server sends is read as it was sent", () => {
  for (const message of MESSAGES) {
    const read = readServerMessage(message);
    assert(read.ok, JSON.stringify(read));
    assertEquals(read.value, message);
  }
});

Deno.test("server messages: a message the server got wrong is refused by the field at fault", () => {
  const [welcome, subscribed, done, , refused, , blocks, changes] = MESSAGES;
  // Each case is a message with one field wrong and the path the refusal must start with.
  const cases: [unknown, string][] = [
    [{ ...welcome, peer: { ...PEER, kind: "robot" } }, "welcome.peer.kind"],
    [{ ...subscribed, state: [1, 2] }, "subscribed.state"],
    [{ ...done, seq: 1.5 }, "done.seq: must be a whole number"],
    [{ ...refused, code: "nope" }, "refused.code"],
    [{ ...blocks, blocks: [{ ...BLOCK, x: Number.NaN }] }, "blocks.blocks[0].x"],
    [{ ...blocks, blocks: [{ ...BLOCK, kind: "kanban" }] }, "blocks.blocks[0].kind"],
    [{ ...changes, commits: [{ session: "s1" }] }, 'changes.commits[0]: missing field "id"'],
    [{ ...done, extra: 1 }, 'done: unexpected field "extra"'],
    [{ ...done, history: { undo: -1, redo: 0 } }, "done.history.undo"],
    [{ ...done, history: undefined }, "done.history"],
    [{ type: "hello", id: 1 }, "server.type"],
    [{ ...MENTION, author: { kind: "robot", name: "x" } }, "mentioned.author.kind"],
    [{ ...MENTION, text: "" }, "mentioned.text"],
    [{ ...MENTION, text: " padded " }, "mentioned.text"],
    [{ ...MENTION, text: "x".repeat(10_001) }, "mentioned.text"],
    [{ ...MENTION, at: -1 }, "mentioned.at"],
    [{ ...MENTION, thread: "" }, "mentioned.thread"],
    [{ ...MENTION, extra: 1 }, 'mentioned: unexpected field "extra"'],
    [{
      ...changes,
      commits: [{ session: "s1", id: 1, seq: 1, blocks: [], note: null, comments: "yes" }],
    }, "changes.commits[0].comments"],
    [{ id: 1 }, "server"],
  ];
  for (const [value, problem] of cases) {
    const found = refusal(value);
    assert(found.startsWith(problem), `${found} (wanted ${problem})`);
  }
});

Deno.test("server messages: edge: the limits hold exactly", () => {
  const presence = (count: number) => ({
    type: "presence",
    board: BOARD,
    presence: Array.from({ length: count }, (_, index) => ({
      ...PEER,
      session: `s${index}`,
      cursor: null,
      selection: [],
    })),
  });
  assertEquals(refusal(presence(MAX_PRESENCE)), "ok");
  assert(refusal(presence(MAX_PRESENCE + 1)).includes("at most"));
  // A block's text may be as long as the board holds, past what one edit may write.
  assertEquals(
    refusal({ ...MESSAGES[6], blocks: [{ ...BLOCK, text: "x".repeat(2_000_000) }] }),
    "ok",
  );
  // Positions are any finite number, as the board holds them.
  for (const x of [Number.MAX_VALUE, -Number.MAX_VALUE, 0, -0]) {
    assertEquals(refusal({ ...MESSAGES[6], blocks: [{ ...BLOCK, x }] }), "ok", String(x));
  }
  assert(refusal({ ...MESSAGES[6], blocks: [{ ...BLOCK, x: Infinity }] }) !== "ok");
  assertEquals(refusal({ ...MESSAGES[2], id: Number.MAX_SAFE_INTEGER }), "ok");
  assert(refusal({ ...MESSAGES[2], id: Number.MAX_SAFE_INTEGER + 1 }) !== "ok");
});

Deno.test("server messages: hostile: inherited, smuggled and non-object values are refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const [index, value] of VALUE_EDGES.entries()) assert(refusal(value) !== "ok", `${index}`);
    assert(refusal(Object.create(MESSAGES[2] ?? {})) !== "ok");
    const smuggled = JSON.parse('{"type":"done","id":1,"seq":null,"__proto__":{"x":1}}');
    assertEquals(refusal(smuggled), 'done: unexpected field "__proto__"');
    for (const word of PROTOTYPE_WORDS) {
      assert(refusal({ type: word, id: 1 }) !== "ok", word);
      assert(refusal({ ...MESSAGES[2], [word]: 1 }) !== "ok", word);
    }
  });
});

Deno.test("server messages: a client given a message it cannot read closes, answering what waits", async () => {
  const [server, client] = inProcessPair();
  const received: ServerMessage[] = [];
  let closed = false;
  client.onClose(() => (closed = true));
  // The client end reads as the collaboration client and the gateway do.
  client.onMessage((message) => {
    const read = readServerMessage(message);
    if (read.ok) received.push(read.value);
    else client.close();
  });
  server.send(MESSAGES[2]);
  server.send({ type: "done", id: "7", seq: null });
  server.send(MESSAGES[2]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(received.length, 1, "nothing after the bad message is read");
  assert(closed);
});
