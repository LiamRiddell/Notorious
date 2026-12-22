/**
 * `board_text_replace` through the gateway (#1252): the agent's tool for find and replace. The
 * gateway sends the command to the board as a run and says what the board answered: how many
 * times the words were replaced and in how many items, and each item left alone with why and who
 * holds it, in words the agent reads and in structured form. A read-only agent is not offered the
 * tool, a board out of scope is refused, and hostile text in the answer is only text.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type ServerMessage, type Transport } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board server that welcomes, subscribes, and answers every run with `done`; the runs it was
 * sent are kept.
 */
function boardServer(runs: unknown[], done: ServerMessage | null): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      server.send({
        type: "subscribed",
        id,
        board: BOARD,
        seq: 7,
        state: new Uint8Array(),
        locks: [],
        presence: [],
      });
    } else {
      runs.push(raw);
      server.send(done === null ? { type: "done", id, seq: null } : { ...done, id });
    }
  });
  return client;
}

/**
 * A gateway whose board answers runs with `done`, and a session on it with `scope`.
 */
function setUp(scope: Scope, done: ServerMessage | null) {
  const runs: unknown[] = [];
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => boardServer(runs, done),
  });
  const { session } = gateway.initialize({ scope }, {
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "Research" } },
  });
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, runs };
}

/**
 * Each call's request id: ids are used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool and answers its text and structured result.
 */
async function call(gateway: McpGateway, session: AgentSession, name: string, args: unknown) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["content"] : undefined;
  const first = Array.isArray(content) ? content[0] : undefined;
  const structured = isRecord(result) ? result["structuredContent"] : undefined;
  return {
    error: isRecord(result) && result["isError"] === true,
    text: isRecord(first) && typeof first["text"] === "string" ? first["text"] : "",
    content: isRecord(structured) ? structured : {},
  };
}

const WRITER: Scope = { readOnly: false, boards: "all" };

Deno.test("board_text_replace: the answer says how much changed and names what was left alone", async () => {
  const { gateway, session, runs } = setUp(WRITER, {
    type: "done",
    id: 1,
    seq: 9,
    replaced: { occurrences: 7, items: 5, skipped: 2 },
    skipped: [
      { id: "n1", kind: "note", reason: "locked", by: { kind: "person", name: "Ana" } },
      { id: "s2", kind: "sticky", reason: "held", by: { kind: "agent", name: "Other" } },
    ],
  });
  const result = await call(gateway, session, "board_text_replace", {
    board: BOARD,
    find: "team",
    replace: "crew",
  });
  assertEquals(result.error, false);
  assertEquals(
    result.text,
    "Done. The board is at change 9. Replaced 7 times in 5 items. Left alone: " +
      "note n1 (locked by Ana); sticky s2 (held by Other right now).",
  );
  assertEquals(result.content["replaced"], { occurrences: 7, items: 5, skipped: 2 });
  assert(Array.isArray(result.content["skipped"]) && result.content["skipped"].length === 2);
  // The command went to the board as a run, with the input as the agent sent it.
  assertEquals(runs.length, 1);
  assert(JSON.stringify(runs[0]).includes("board.text.replace"));
  await gateway.closeAll();
});

Deno.test("board_text_replace: nothing replaced, and a skipped list longer than the answer holds", async () => {
  // A replace that finds nothing says so; one that left more than the answer names counts the rest.
  const none = setUp(WRITER, {
    type: "done",
    id: 1,
    seq: null,
    replaced: { occurrences: 0, items: 0, skipped: 0 },
  });
  const empty = await call(none.gateway, none.session, "board_text_replace", {
    board: BOARD,
    find: "nothing",
    replace: "x",
  });
  assertEquals(empty.text, "Done. Nothing was replaced.");
  await none.gateway.closeAll();
  const many = setUp(WRITER, {
    type: "done",
    id: 1,
    seq: 4,
    replaced: { occurrences: 1, items: 1, skipped: 1_500 },
    skipped: [{ id: "n1", kind: "shape", reason: "too_long" }],
  });
  const long = await call(many.gateway, many.session, "board_text_replace", {
    board: BOARD,
    find: "a",
    replace: "b",
  });
  assertEquals(
    long.text,
    "Done. The board is at change 4. Replaced once in 1 item. Left alone: " +
      "shape n1 (the replacement would make its text too long) and 1499 more.",
  );
  await many.gateway.closeAll();
});

Deno.test("board_text_replace: a read-only agent is not offered it and is refused when it calls it", async () => {
  const { gateway, session, runs } = setUp({ readOnly: true, boards: "all" }, null);
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: 3, method: "tools/list", params: {} },
  });
  assert(listed !== null && "result" in listed && isRecord(listed.result));
  const tools = Array.isArray(listed.result["tools"]) ? listed.result["tools"] : [];
  assertEquals(
    tools.some((tool) => isRecord(tool) && tool["name"] === "board_text_replace"),
    false,
  );
  const refused = await call(gateway, session, "board_text_replace", {
    board: BOARD,
    find: "a",
    replace: "b",
  });
  assertEquals(refused.error, true);
  assertEquals(runs, []);
  await gateway.closeAll();
});

Deno.test("board_text_replace: a board out of scope is refused and the board is never asked", async () => {
  const { gateway, session, runs } = setUp({
    readOnly: false,
    boards: ["01JB8Q00000000000000000OTH"],
  }, null);
  const refused = await call(gateway, session, "board_text_replace", {
    board: BOARD,
    find: "a",
    replace: "b",
  });
  assertEquals(refused.error, true);
  assertEquals(runs, []);
  await gateway.closeAll();
});

Deno.test("board_text_replace: input out of shape is refused before the board is asked", async () => {
  await expectPrototypeUntouched(async () => {
    const { gateway, session, runs } = setUp(WRITER, null);
    const bad: unknown[] = [
      { board: BOARD },
      { board: BOARD, find: "", replace: "x" },
      { board: BOARD, find: "a" },
      { board: BOARD, find: "a", replace: "x", types: ["links"] },
      { board: BOARD, find: "a", replace: "x", ids: [] },
      { board: BOARD, find: "a", replace: "x", first: "yes" },
      { board: BOARD, find: "a", replace: "\u202E", extra: 1 },
      ...PROTOTYPE_WORDS.map((word) => ({ board: BOARD, find: "a", replace: "x", types: [word] })),
    ];
    for (const input of bad) {
      const result = await call(gateway, session, "board_text_replace", input);
      assertEquals(result.error, true, JSON.stringify(input));
    }
    assertEquals(runs, []);
    await gateway.closeAll();
  });
});
