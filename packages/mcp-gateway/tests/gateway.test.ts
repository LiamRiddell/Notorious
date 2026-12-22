import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { boolean, fieldsOf, number, read, text } from "@notorious/validation";
import {
  AgentSession,
  boardUri,
  ERRORS,
  McpGateway,
  readAddress,
  readIncoming,
  refuseOutsider,
  SESSION_END_MS,
  SESSION_IDLE_MS,
  writerName,
} from "../module.ts";
import { readArguments } from "../src/tools.ts";
import { createRegistry, InputError, object, type SelectionCommand } from "@notorious/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * What the fake board server reads of each message the gateway sends it.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * The part of a tool result these tests read.
 */
const TOOL_RESULT = fieldsOf({ isError: boolean() });

Deno.test("json-rpc: requests, notifications and responses are told apart", () => {
  assertEquals(readIncoming({ jsonrpc: "2.0", id: 1, method: "ping" }), {
    kind: "request",
    request: { id: 1, method: "ping", params: {} },
  });
  assertEquals(readIncoming({ jsonrpc: "2.0", method: "notifications/initialized" }), {
    kind: "notification",
    notification: { method: "notifications/initialized", params: {} },
  });
  assertEquals(readIncoming({ jsonrpc: "2.0", id: "a", result: {} }), { kind: "response" });
});

Deno.test("json-rpc: hostile: anything else is an invalid request, never a throw", () => {
  const bad: unknown[] = [
    ...VALUE_EDGES,
    [],
    [{ jsonrpc: "2.0", id: 1, method: "ping" }],
    { jsonrpc: "1.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: 1.5, method: "ping" },
    { jsonrpc: "2.0", id: {}, method: "ping" },
    { jsonrpc: "2.0", id: "x".repeat(257), method: "ping" },
    { jsonrpc: "2.0", id: 1, method: "" },
    { jsonrpc: "2.0", id: 1, method: "x".repeat(129) },
    { jsonrpc: "2.0", id: 1, method: "ping", params: [] },
    { jsonrpc: "2.0", id: 1, method: "ping", params: null },
    { jsonrpc: "2.0" },
  ];
  for (const value of bad) {
    const incoming = readIncoming(value);
    assertEquals(incoming.kind, "invalid", typeof value);
    if (incoming.kind === "invalid" && "error" in incoming.response) {
      assertEquals(incoming.response.error.code, ERRORS.invalidRequest);
    }
  }
});

Deno.test("resources: addresses name a board and its parts, and nothing else", () => {
  assertEquals(readAddress("notorious://boards"), { board: null, part: "list" });
  assertEquals(readAddress(boardUri(BOARD)), { board: BOARD, part: "board" });
  assertEquals(readAddress(boardUri(BOARD, "locks")), { board: BOARD, part: "locks" });
  assertEquals(readAddress(boardUri(BOARD, "activity")), { board: BOARD, part: "activity" });
  assertEquals(readAddress(boardUri(BOARD, "comments")), { board: BOARD, part: "comments" });
  // A block link (#225) names some blocks of a board, exactly as Copy link writes it.
  assertEquals(readAddress(`${boardUri(BOARD)}/blocks/n1,n2`), {
    board: BOARD,
    part: "blocks",
    blocks: ["n1", "n2"],
  });
  for (
    const uri of [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      `${boardUri(BOARD)}/`,
      `${boardUri(BOARD)}/history`,
      `${boardUri(BOARD)}/blocks/`,
      `${boardUri(BOARD)}/blocks/n1/`,
      ` ${boardUri(BOARD)}/blocks/n1`,
      `${boardUri(BOARD)}/blocks/${"n,".repeat(5_000)}n`,
      `${boardUri(BOARD)}/../secrets`,
      "notorious://boards/../../etc/passwd",
      `NOTORIOUS://boards/${BOARD}`,
      `notorious://boards/${BOARD.toLowerCase()}`,
      `file:///${BOARD}`,
      null,
      42,
    ]
  ) {
    assertEquals(readAddress(uri), undefined, String(uri));
  }
});

Deno.test("names: an agent's name is cleaned of controls and direction marks, and kept short", () => {
  assertEquals(writerName("Research agent"), "Research agent");
  assertEquals(writerName(undefined, "", "  Claude  "), "Claude");
  assertEquals(writerName("Evil‮gnp.exe"), "Evilgnp.exe");
  assertEquals(writerName("a\u0000b\u001fc​d"), "abcd");
  assertEquals(writerName("x".repeat(200)).length, 80);
  assertEquals(writerName("\uD800"), "Agent");
  assertEquals(writerName(null, 7, {}, "‮"), "Agent");
});

Deno.test("names: hostile: tag characters and invisible formatting leave an agent's name (#831)", () => {
  // "Planner" followed by "ADMIN" in tag characters, which no one would see beside the cursor.
  const tagged = `Planner${
    Array.from("ADMIN", (letter) => String.fromCodePoint(0xe0000 + letter.charCodeAt(0))).join("")
  }`;
  assertEquals(writerName(tagged), "Planner");
  assertEquals(writerName("Plan\u00ADner\u2060\u0085"), "Planner");
  assertEquals(writerName("\u{E0041}\u{E0042}", "Second"), "Second", "an all-hidden name is none");
});

Deno.test("http: only this computer's own Host and pages get in", () => {
  const request = (headers: Record<string, string>) =>
    new Request("http://127.0.0.1:4000/mcp", { method: "POST", headers });
  assertEquals(refuseOutsider(request({ host: "127.0.0.1:4000" }), 4000), null);
  assertEquals(refuseOutsider(request({ host: "localhost:4000" }), 4000), null);
  assertEquals(
    refuseOutsider(request({ host: "localhost:4000", origin: "http://127.0.0.1:9" }), 4000),
    null,
  );
  for (
    const headers of [
      { host: "evil.example:4000" },
      { host: "127.0.0.1:4001" },
      { host: "127.0.0.1" },
      { host: "127.0.0.1:4000", origin: "https://evil.example" },
      { host: "127.0.0.1:4000", origin: "null" },
      { host: "127.0.0.1:4000", origin: "http://localhost.evil.example" },
    ]
  ) {
    assertEquals(refuseOutsider(request(headers), 4000)?.status, 403, JSON.stringify(headers));
  }
});

/**
 * The reply a fake board server gives each request: a welcome, a subscription to an empty
 * board, or a refusal for everything else.
 */
function fakeReply(type: string, id: number): Record<string, unknown> {
  const peer = { kind: "agent", name: "a", session: "s1" };
  if (type === "hello") return { type: "welcome", id, peer };
  const state = new Uint8Array();
  if (type === "subscribe") {
    return { type: "subscribed", id, board: BOARD, seq: 0, state, locks: [], presence: [] };
  }
  return { type: "refused", id, code: "invalid", message: "fake", locks: [], retryAfter: null };
}

/**
 * A board server that answers hello and subscribe, then refuses everything, so the gateway's
 * own paths can be tested without a collaboration server.
 */
function fakeServer(): () => Transport {
  return () => {
    const [server, client] = inProcessPair();
    server.onMessage((raw) => {
      const message = read(SENT, raw);
      server.send(fakeReply(message.type, message.id));
    });
    return client;
  };
}

Deno.test("gateway: sessions are light records that end when idle", async () => {
  let now = 0;
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: fakeServer(),
    now: () => now,
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Tester" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  assertEquals(session.name, "Tester");
  assertEquals(gateway.size, 1);
  // A refusal from the board comes back as a tool result; an unknown method, as an error.
  const refused = await gateway.handle(session, {
    kind: "request",
    request: {
      id: 2,
      method: "tools/call",
      params: { name: "board_block_read", arguments: { board: BOARD } },
    },
  });
  assert(refused !== null && "result" in refused);
  assertEquals(read(TOOL_RESULT, refused.result).isError, true);
  const unknown = await gateway.handle(session, {
    kind: "request",
    request: { id: 3, method: "x/y", params: {} },
  });
  assert(unknown !== null && "error" in unknown);
  assertEquals(unknown.error.code, ERRORS.methodNotFound);
  // Half an hour without a request lets go of its locks; the session lives on (ADR-0665).
  now += SESSION_IDLE_MS + 1;
  gateway.sweep();
  assertEquals(gateway.size, 1);
  // Twelve hours without one ends it.
  now += SESSION_END_MS;
  gateway.sweep();
  assertEquals(gateway.size, 0);
  assertEquals(gateway.session(session.id), undefined);
  await gateway.closeAll();
});

/**
 * Whether calling `name` is refused with the answer that the agent may only read.
 */
async function refusedAsWrite(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
): Promise<boolean> {
  const called = await gateway.handle(session, {
    kind: "request",
    request: { id: 3, method: "tools/call", params: { name, arguments: { board: BOARD } } },
  });
  if (called === null || !("result" in called)) return false;
  return read(TOOL_RESULT, called.result).isError &&
    JSON.stringify(called.result).includes("only read");
}

/**
 * Stand-ins for two of the voting plugin's commands (ADR-0364): selection commands that take part
 * in the board's dot vote, which a reader may not run. The plugin's own carry `votes` too
 * (`packages/plugin-voting`).
 */
const VOTE_STAND_INS: readonly SelectionCommand[] = ["board.vote.start", "board.vote.end"].map(
  (name) => ({
    kind: "selection",
    name,
    title: name,
    description: "Stands in for a vote command of the voting plugin.",
    effect: "read",
    votes: true,
    input: object({}),
    select: (_given, _source, current) => ({ selection: current, dropped: [], note: null }),
  }),
);

Deno.test("gateway: an agent that may only read is neither offered nor allowed the summon and vote commands", async () => {
  const gateway = new McpGateway({
    registry: createRegistry([{ plugin: "voting", commands: VOTE_STAND_INS }]),
    boards: { list: () => [] },
    connect: fakeServer(),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Reader" } } };
  const { session } = gateway.initialize({ scope: { readOnly: true, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  // The tool list leaves summon and the vote out for a reader but keeps release, which changes
  // nothing.
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: 2, method: "tools/list", params: {} },
  });
  assert(listed !== null && "result" in listed);
  const names = JSON.stringify(listed.result);
  assert(!names.includes("board_presence_summon"));
  assert(names.includes("board_presence_release"));
  assert(!names.includes("board_vote_start") && !names.includes("board_vote_end"));
  // Calling one anyway is refused as a write.
  for (const name of ["board_presence_summon", "board_vote_start", "board_vote_end"]) {
    assertEquals(await refusedAsWrite(gateway, session, name), true, name);
  }
  await gateway.closeAll();
});

Deno.test("gateway: the first message must be initialize", () => {
  const gateway = new McpGateway({ boards: { list: () => [] }, connect: fakeServer() });
  const { session, response } = gateway.initialize(
    { scope: { readOnly: true, boards: [] } },
    { id: 1, method: "tools/list", params: {} },
  );
  assertEquals(session, undefined);
  assert("error" in response);
  assertEquals(response.error.code, ERRORS.invalidRequest);
});

Deno.test("writerName: keeps whole characters, emoji included, and cuts between them", () => {
  assertEquals(writerName("Agent \u{1F916}"), "Agent \u{1F916}");
  // 79 letters then an emoji: the cut at 80 units cannot hold the emoji whole, so it is left out.
  const name = writerName(`${"a".repeat(79)}\u{1F916}\u{1F916}`);
  assert(name.isWellFormed(), name);
  assertEquals(name, "a".repeat(79));
  // A name made only of hidden characters falls back, and a huge one is read quickly.
  assertEquals(writerName("​‮⁦﻿"), "Agent");
  const started = performance.now();
  assertEquals(writerName("b".repeat(5_000_000)).length, 80);
  assertFasterThan(performance.now() - started, 200, "the time limit");
});

Deno.test("readArguments: hostile: only a plain object of fields is read as a tool's arguments", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(readArguments({ board: BOARD }), { board: BOARD });
    assertEquals(readArguments({}), {});
    const refused = [
      [],
      "board",
      null,
      Object.create({ board: BOARD }),
      JSON.parse('{"__proto__":{"board":"x"}}'),
      Object.fromEntries(Array.from({ length: 1_001 }, (_, index) => [`f${index}`, index])),
    ];
    for (const value of refused) assertThrows(() => readArguments(value), InputError, "arguments");
    // The names an object inherits through are refused; other prototype words are ordinary
    // field names here, which the command's own input then refuses.
    for (const word of PROTOTYPE_WORDS) {
      if (["__proto__", "constructor", "prototype"].includes(word)) {
        assertThrows(() => readArguments({ [word]: 1 }), InputError, word);
      } else {
        assert(Object.hasOwn(readArguments({ [word]: 1 }), word), word);
      }
    }
  });
});
