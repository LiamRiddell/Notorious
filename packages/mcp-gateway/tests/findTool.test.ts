/**
 * `board_find` through the gateway (#210): the agent's tool for the find bar's question. The
 * gateway asks the host's search for the ids first, for the board named and only when the agent
 * may use it, then reads the board and answers the ids in reading order. A host with no index,
 * a board out of scope, a query of spaces, hostile words and a search that fails are each answered
 * as a tool result, never a crash.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { AgentSession, type FindRunner, McpGateway, type Scope } from "../module.ts";
import { NotFoundError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A note as a read answers it, at a place.
 */
function note(id: string, x: number, y: number) {
  return {
    id,
    kind: "note" as const,
    x,
    y,
    w: 300,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A board server that answers every read with three notes: `a` at the top right, `b` at the top
 * left and `c` below.
 */
function boardServer(reads: string[]): Transport {
  // A hello is welcomed, a subscribe answered with an empty state, and every read with the notes.
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    // Read the message as text and a number only, then answer by its type.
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
      reads.push(type);
      server.send({
        type: "blocks",
        id,
        board: BOARD,
        seq: 7,
        blocks: [note("a", 900, 0), note("b", 0, 0), note("c", 0, 600)],
        connectors: [],
      });
    }
  });
  return client;
}

/**
 * A gateway whose search is `find`, and a session on it with `scope`.
 */
function setUp(scope: Scope, find: FindRunner | undefined) {
  const reads: string[] = [];
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => boardServer(reads),
    ...(find === undefined ? {} : { find }),
  });
  const { session } = gateway.initialize({ scope }, {
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "Research" } },
  });
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, reads };
}

/**
 * Each call's request id: ids are used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool and answers its result.
 */
async function call(gateway: McpGateway, session: AgentSession, name: string, args: unknown) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  return {
    error: isRecord(result) && result["isError"] === true,
    content: isRecord(content) ? content : {},
  };
}

const WHOLE: Scope = { readOnly: true, boards: "all" };

Deno.test("board_find: the ids the search found, in reading order, with the total", async () => {
  const asked: unknown[] = [];
  const { gateway, session, reads } = setUp(WHOLE, (board, query, kinds, vault) => {
    asked.push([board, query, kinds, vault]);
    return Promise.resolve({ ids: ["c", "a", "b"], total: 3 });
  });
  const result = await call(gateway, session, "board_find", { board: BOARD, query: "budget" });
  assertEquals(result.error, false);
  assertEquals(result.content["ids"], ["b", "a", "c"]);
  assertEquals(result.content["total"], 3);
  assertEquals(result.content["indexing"], false);
  assertEquals(asked, [[BOARD, "budget", null, null]]);
  assertEquals(reads, ["read"]);
  await gateway.closeAll();
});

Deno.test("board_find: a filter narrows the kinds the search is asked for", async () => {
  const asked: unknown[] = [];
  const { gateway, session } = setUp(WHOLE, (_board, _query, kinds) => {
    asked.push(kinds);
    return Promise.resolve({ ids: [], total: 0 });
  });
  await call(gateway, session, "board_find", { board: BOARD, query: "x", types: ["stickies"] });
  assertEquals(asked, [["sticky"]]);
  await gateway.closeAll();
});

Deno.test("board_find: a read-only agent may find, and the tool is a read", async () => {
  const { gateway, session } = setUp(WHOLE, () => Promise.resolve({ ids: ["a"], total: 1 }));
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: 3, method: "tools/list", params: {} },
  });
  assert(response !== null && "result" in response && isRecord(response.result));
  const tools = Array.isArray(response.result["tools"]) ? response.result["tools"] : [];
  const find = tools.find((tool) => isRecord(tool) && tool["name"] === "board_find");
  assert(isRecord(find), "board_find is offered");
  const annotations = find["annotations"];
  assert(isRecord(annotations) && annotations["readOnlyHint"] === true);
  const schema = find["inputSchema"];
  assert(isRecord(schema) && isRecord(schema["properties"]) && "board" in schema["properties"]);
  const result = await call(gateway, session, "board_find", { board: BOARD, query: "a" });
  assertEquals(result.error, false);
  await gateway.closeAll();
});

Deno.test("board_find: a board out of the agent's scope is refused before the search is asked", async () => {
  let asked = 0;
  const { gateway, session, reads } = setUp({ readOnly: true, boards: [OTHER] }, () => {
    asked++;
    return Promise.resolve({ ids: ["a"], total: 1 });
  });
  const result = await call(gateway, session, "board_find", { board: BOARD, query: "a" });
  assertEquals(result.error, true);
  assertEquals(asked, 0, "the search never ran for a board out of scope");
  assertEquals(reads, [], "and the board was never read");
  await gateway.closeAll();
});

Deno.test("board_find: a query of spaces finds nothing and the search is not asked", async () => {
  let asked = 0;
  const { gateway, session } = setUp(WHOLE, () => {
    asked++;
    return Promise.resolve({ ids: ["a"], total: 1 });
  });
  for (const query of ["", " ", "\t\r\n"]) {
    const result = await call(gateway, session, "board_find", { board: BOARD, query });
    assertEquals(result.error, false);
    assertEquals(result.content["ids"], []);
    assertEquals(result.content["total"], 0);
  }
  assertEquals(asked, 0);
  await gateway.closeAll();
});

Deno.test("board_find: a host with no search, a board it cannot search and a failing search are refusals", async () => {
  for (
    const find of [undefined, () => Promise.resolve(null), () => Promise.reject(new Error("x"))]
  ) {
    const { gateway, session } = setUp(WHOLE, find);
    const result = await call(gateway, session, "board_find", { board: BOARD, query: "a" });
    assertEquals(result.error, true);
    assertEquals(result.content["code"], "no_board");
    await gateway.closeAll();
  }
});

Deno.test("board_find: a search that refuses logs nothing, and one that fails is logged, never told", async () => {
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const refusing = setUp(WHOLE, () => Promise.reject(new NotFoundError({ message: "no index" })));
    const refused = await call(refusing.gateway, refusing.session, "board_find", {
      board: BOARD,
      query: "a",
    });
    assertEquals(refused.content["code"], "no_board");
    assertEquals(lines, []);
    await refusing.gateway.closeAll();
    const secret = "<script>__proto__ C:\Users\someone\vault</script>";
    const failing = setUp(WHOLE, () => Promise.reject(new TypeError(secret)));
    const failed = await call(failing.gateway, failing.session, "board_find", {
      board: BOARD,
      query: "a",
    });
    assertEquals(failed.content["code"], "no_board");
    assert(!JSON.stringify(failed.content).includes("someone"), "the agent is not told the fault");
    assertEquals(lines.length, 1);
    assert(lines[0]?.includes('"agent"'), lines[0]);
    await failing.gateway.closeAll();
  } finally {
    restore();
  }
});

Deno.test("board_find: a query too long, a filter not in the list and extra fields are refused by name", async () => {
  const { gateway, session } = setUp(WHOLE, () => Promise.resolve({ ids: [], total: 0 }));
  const bad: unknown[] = [
    { board: BOARD, query: "x".repeat(257) },
    { board: BOARD, query: "a", types: ["comments"] },
    { board: BOARD, query: "a", types: PROTOTYPE_WORDS },
    { board: BOARD, query: 5 },
    { board: BOARD },
    { board: BOARD, query: "a", note: "why" },
  ];
  for (const args of bad) {
    const result = await call(gateway, session, "board_find", args);
    assertEquals(result.error, true, JSON.stringify(args).slice(0, 80));
  }
  await gateway.closeAll();
});

Deno.test("board_find: hostile words reach the search as text and leave Object.prototype alone", async () => {
  await expectPrototypeUntouched(async () => {
    const seen: string[] = [];
    const { gateway, session } = setUp(WHOLE, (_board, query) => {
      seen.push(query);
      return Promise.resolve({ ids: ["a"], total: 1 });
    });
    for (const query of [...PROTOTYPE_WORDS, ...TEXT_EDGES.filter((text) => text.length <= 256)]) {
      const result = await call(gateway, session, "board_find", { board: BOARD, query });
      // Blank or not, a query is text: the answer is a result. Only a lone surrogate, which is not
      // text at all, is refused (by name, never a crash).
      assertEquals(result.error, query === "\uD800", JSON.stringify(query.slice(0, 20)));
    }
    // Every word of text that is not blank went to the search as it was typed.
    assert(PROTOTYPE_WORDS.every((word) => seen.includes(word)));
    await gateway.closeAll();
  });
});
