/**
 * @module
 * Answer schemas for the first five reads (ADR-0413, #1771): `board.block.read`,
 * `board.graph.read`, `board.find`, `vault.search` and `board.comment.list` each carry the schema
 * of what they answer, and each answer is checked against it here, from a real collaboration
 * server through the gateway as the core runs them: a whole-board read with a connector, board
 * links (one to a board the agent may use, one to a board the vault does not hold) and a comment
 * thread; a read of one block; the relationships; a find; and a vault search. The tools give the
 * schema as `outputSchema`, and a Code Mode script reads the typed answer with no cast. Hostile:
 * an answer with a field the schema does not name, a prototype word and a list past its limit
 * are refused.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { createRegistry, MAX_VAULT_SEARCH_LIMIT } from "@notorious/commands";
import { Board } from "@notorious/model";
import { AgentSession, CodeModeRunner, McpGateway } from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import {
  BLOCK_READ_ANSWER,
  FIND_ANSWER,
  GRAPH_READ_ANSWER,
  MAX_VAULT_SEARCH_ANSWER_HITS,
  type Schema,
  VAULT_SEARCH_ANSWER,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000AS1";
const OTHER = "01JB8Q00000000000000000AS2";
const ABSENT = "01JB8Q00000000000000000AS9";

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board of two notes joined by a connector, two board links and a comment thread on a server;
 * a gateway in front of it whose find and vault search answer from stand-ins; and a session in
 * the mode asked for.
 */
function setUp() {
  // The board an agent reads, and the board one of its links opens.
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "budget plan" });
  board.addBlock({ id: "n2", kind: "note", x: 400, y: 0, w: 320, h: 120, text: "costs" });
  board.addBlock({ id: "l1", kind: "boardLink", x: 0, y: 300, w: 240, h: 80, target: OTHER });
  board.addBlock({ id: "l2", kind: "boardLink", x: 300, y: 300, w: 240, h: 80, target: ABSENT });
  board.addConnector("c1", "n1", "n2", "then");
  const author = { kind: "person", name: "Ana" } as const;
  board.addComment(
    "t1",
    { type: "block", block: "n1", x: 0.5, y: 0.5 },
    {
      id: "m1",
      text: "Check this",
      mentions: [],
    },
    author,
    1,
  );
  board.commit("the board");
  server.openBoard(BOARD, board);
  server.openBoard(OTHER, Board.create());
  // The search index and the vault answer as the core would.
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }, { id: OTHER, name: "Costs" }] },
    connect: inProcessConnect(server),
    find: () => Promise.resolve({ ids: ["n1", "c1"], total: 2 }),
    vault: (command) =>
      Promise.resolve(
        command === "vault.search"
          ? {
            total: 1,
            reading: 0,
            words: ["budget"],
            hits: [{ board: BOARD, boardName: "Plan", id: "n1", kind: "note", score: 3.5 }],
          }
          : {},
      ),
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  let nextId = 10;
  const open = (mcpMode: "tools" | "code") => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize({ scope: { readOnly: false, boards: "all" }, mcpMode }, start);
    assert(made.session instanceof AgentSession);
    gateway.attach(made.session, () => {});
    return made.session;
  };
  const ask = async (session: AgentSession, method: string, params: Record<string, unknown>) => {
    const response = await gateway.handle(session, {
      kind: "request",
      request: { id: nextId++, method, params },
    });
    assert(response !== null && "result" in response, JSON.stringify(response));
    assert(isRecord(response.result));
    return response.result;
  };
  const call = async (session: AgentSession, name: string, args: Record<string, unknown>) => {
    const result = await ask(session, "tools/call", { name, arguments: args });
    assert(result["isError"] !== true, JSON.stringify(result));
    const content = result["structuredContent"];
    assert(isRecord(content));
    return content;
  };
  const close = async () => {
    await gateway.closeAll();
    server.close();
  };
  return { server, open, ask, call, close };
}

/**
 * Checks `value` against `schema`, failing with the problem the schema found.
 */
function holds(schema: Schema<unknown>, value: unknown, what: string): void {
  const read = check(schema, value);
  assert(read.ok, `${what}: ${read.ok ? "" : JSON.stringify(read.problem)}`);
}

Deno.test("answer schemas: each read's answer holds to its schema, from a real board", async () => {
  const { open, call, close } = setUp();
  try {
    const session = open("tools");
    const whole = await call(session, "board_block_read", { board: BOARD });
    holds(BLOCK_READ_ANSWER, whole, "a whole-board read");
    // The read carries what the schema has room for: the links' targets and the thread.
    const blocks = Array.isArray(whole["blocks"]) ? whole["blocks"] : [];
    const states = blocks.flatMap((block) =>
      isRecord(block) && typeof block["targetState"] === "string" ? [block["targetState"]] : []
    );
    assertEquals(states.sort(), ["missing", "ok"]);
    assert(Array.isArray(whole["comments"]) && whole["comments"].length === 1);
    holds(
      BLOCK_READ_ANSWER,
      await call(session, "board_block_read", { board: BOARD, ids: ["n1"] }),
      "one block",
    );
    // board.graph.read answers this same section (its plugin's tests hold the command to it).
    const section = whole["relationships"];
    assert(isRecord(section));
    holds(GRAPH_READ_ANSWER, { seq: whole["seq"], ...section }, "relationships");
    holds(
      FIND_ANSWER,
      await call(session, "board_find", { board: BOARD, query: "budget" }),
      "a find",
    );
    holds(
      VAULT_SEARCH_ANSWER,
      await call(session, "vault_search", { query: "budget" }),
      "a search",
    );
  } finally {
    await close();
  }
});

Deno.test("answer schemas: each command that declares an answer gives it as its tool's outputSchema", async () => {
  const { open, ask, close } = setUp();
  try {
    const listed = await ask(open("tools"), "tools/list", {});
    const tools = Array.isArray(listed["tools"]) ? listed["tools"].filter(isRecord) : [];
    // Read from the registry, so a command that declares an answer later is held to it too. The
    // answers of every such tool are checked in `apps/desktop/tests/toolAnswerSchemas.test.ts`.
    const registry = createRegistry();
    for (const tool of tools) {
      assertEquals(tool["outputSchema"], registry.fromTool(tool["name"])?.output?.json);
    }
    assert(tools.some((tool) => tool["outputSchema"] !== undefined));
    const read = tools.find((tool) => tool["name"] === "board_block_read");
    assertEquals(read?.["outputSchema"], BLOCK_READ_ANSWER.json);
  } finally {
    await close();
  }
});

Deno.test("answer schemas: a Code Mode script reads the typed answer with no cast", async () => {
  const { open, call, close } = setUp();
  try {
    const result = await call(open("code"), "notorious_run", {
      script: `const b = notorious.board("${BOARD}");
const read = await b.block.read({});
const found = await b.find({ query: "budget" });
const links = read.blocks.filter((block) => block.targetState === "ok").map((block) => block.id);
return { blocks: read.blocks.length, connectors: read.connectors.length, links, found: found.total };`,
    });
    assertEquals(result["ok"], true, JSON.stringify(result));
    assertEquals(result["returned"], { blocks: 4, connectors: 1, links: ["l1"], found: 2 });
  } finally {
    await close();
  }
});

Deno.test("answer schemas: an answer with what its schema does not name is refused", () => {
  // A well-formed find answer, then the same with each thing the schema must refuse.
  const answer = {
    seq: 4,
    ids: ["n1"],
    total: 1,
    indexing: false,
    matches: [{ id: "n1", kind: "note", inHiddenFrame: false }],
  };
  holds(FIND_ANSWER, answer, "a well-formed find");
  assert(!check(FIND_ANSWER, { ...answer, extra: 1 }).ok, "a field the schema does not name");
  // A prototype word as a field, an id shaped like script, and a list past its limit.
  for (const word of PROTOTYPE_WORDS) {
    assert(
      !check(
        FIND_ANSWER,
        JSON.parse(
          `{"${word}": {"polluted": true}, "seq": 1, "ids": [], "total": 0, "indexing": false, "matches": []}`,
        ),
      ).ok,
      word,
    );
  }
  assert(
    !check(FIND_ANSWER, { ...answer, ids: ["<script>alert(1)</script>"] }).ok,
    "an id shaped like script",
  );
  const hits = Array.from({ length: MAX_VAULT_SEARCH_ANSWER_HITS + 1 }, () => ({
    board: BOARD,
    boardName: "Plan",
    block: "n1",
    kind: "note",
    title: "",
    snippet: "",
    score: 1,
  }));
  assert(!check(VAULT_SEARCH_ANSWER, { total: hits.length, reading: 0, hits }).ok, "too many hits");
  assertEquals(MAX_VAULT_SEARCH_ANSWER_HITS, MAX_VAULT_SEARCH_LIMIT);
  // A match inside a dataset, once, with the blocks that show it (#1675).
  const block = { board: BOARD, boardName: "Plan", block: "t1", kind: "table", title: "Budget" };
  const match = { asset: "01JB8Q0000000000000000DATA", entry: "r4", score: 2, blocks: [block] };
  const pointedAnswer = { total: 0, reading: 0, hits: [], pointedTotal: 1, pointed: [match] };
  assert(check(VAULT_SEARCH_ANSWER, pointedAnswer).ok, "a pointed match reads");
  for (
    const bad of [
      { ...match, asset: "__proto__" },
      { ...match, entry: "<script>" },
      { ...match, blocks: [] },
      { ...match, blocks: Array.from({ length: 101 }, () => block) },
      { ...match, blocks: [{ ...block, board: "../escape" }] },
    ]
  ) {
    assert(
      !check(VAULT_SEARCH_ANSWER, { ...pointedAnswer, pointed: [bad] }).ok,
      JSON.stringify(bad).slice(0, 60),
    );
  }
});
