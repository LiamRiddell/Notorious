/**
 * @module
 * Collapsing a card through the tools agents call (docs/features/collapsible-cards.md, #1509), with
 * the gateway in front of a collaboration server as the core runs them: an agent collapses and
 * expands cards, reads a collapsed card back with its full text and `collapsed: true`, and is refused
 * by name when the board is outside its scope (`not_allowed`), when it may only read (`not_allowed`),
 * and when the card is locked in place (`locked_block`) or another agent holds it (`locked`, naming the
 * holder), each leaving every card as it was. Hostile: a card named like an inherited property and
 * lists of ids out of bounds.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000CD1";
const OTHER_BOARD = "01JB8Q00000000000000000CD2";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with a board of notes a, b, constructor, locked and folded (the last two locked in place by a person, folded collapsed), each holding text, a second board the
 * scoped agent may not use, a gateway in front of it, and a maker of agent sessions with a scope.
 */
function setUp() {
  const server = new CollaborationServer();
  const board = Board.create();
  for (const id of ["a", "b", "constructor", "locked"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 320, h: 240, text: `Text of ${id}` });
  }
  // A person locked one open card and one folded card in place before any agent came.
  board.addBlock({
    id: "folded",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    text: "Text of folded",
    collapsed: true,
  });
  board.setLocked("locked", true, { kind: "person", name: "Ana" });
  board.setLocked("folded", true, { kind: "person", name: "Ana" });
  board.commit();
  server.openBoard(BOARD, board);
  const other = Board.create();
  other.addBlock({ id: "z", kind: "note", x: 0, y: 0, w: 320, h: 240, text: "Other board" });
  other.commit();
  server.openBoard(OTHER_BOARD, other);
  const gateway = new McpGateway({
    boards: {
      list: () => [{ id: BOARD, name: "Budget" }, { id: OTHER_BOARD, name: "Private" }],
    },
    connect: inProcessConnect(server),
  });
  const session = (
    name: string,
    scope: { readOnly: boolean; boards: "all" | readonly string[] } = {
      readOnly: false,
      boards: "all",
    },
  ) => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name } } };
    const made = gateway.initialize({ scope }, start).session;
    assert(made instanceof AgentSession);
    gateway.attach(made, () => {});
    return made;
  };
  return { server, gateway, session };
}

/**
 * Each call's request id, used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool and answers its structured content, and whether it was refused.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly refused: boolean; readonly content: Record<string, unknown> }> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  return {
    refused: isRecord(result) && result["isError"] === true,
    content: isRecord(content) ? content : {},
  };
}

/**
 * The blocks a read of `ids` on `board` answers, as plain records.
 */
async function read(
  gateway: McpGateway,
  session: AgentSession,
  ids: readonly string[],
  board: string = BOARD,
): Promise<Record<string, unknown>[]> {
  const answer = await call(gateway, session, "board_block_read", { board, ids });
  const blocks = answer.content["blocks"];
  return Array.isArray(blocks) ? blocks.filter(isRecord) : [];
}

Deno.test("collapse agents: an agent collapses a card, reads it whole with collapsed true, and expands it", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    const done = await call(gateway, agent, "board_block_collapse", { board: BOARD, ids: ["a"] });
    assertEquals(done.refused, false, JSON.stringify(done.content));
    const [folded] = await read(gateway, agent, ["a"]);
    assertEquals(folded?.["collapsed"], true);
    assertEquals(folded?.["text"], "Text of a", "collapse never hides content from an agent");
    assertEquals(folded?.["h"], 240, "the stored size is untouched");
    // A card beside it, left alone, reads open.
    const [open] = await read(gateway, agent, ["b"]);
    assertEquals([open?.["collapsed"], open?.["text"]], [false, "Text of b"]);
    const expanded = await call(gateway, agent, "board_block_expand", { board: BOARD, ids: ["a"] });
    assertEquals(expanded.refused, false, JSON.stringify(expanded.content));
    const [again] = await read(gateway, agent, ["a"]);
    assertEquals([again?.["collapsed"], again?.["text"]], [false, "Text of a"]);
    // One undo puts the fold back, as for a person.
    const undone = await call(gateway, agent, "board_history_undo", { board: BOARD });
    assertEquals(undone.refused, false);
    assertEquals((await read(gateway, agent, ["a"]))[0]?.["collapsed"], true);
  } finally {
    server.close();
  }
});

Deno.test("collapse agents: a board outside the agent's scope is refused not_allowed and nothing changes", async () => {
  const { server, gateway, session } = setUp();
  try {
    const scoped = session("Scoped", { readOnly: false, boards: [OTHER_BOARD] });
    for (const tool of ["board_block_collapse", "board_block_expand"]) {
      const refused = await call(gateway, scoped, tool, { board: BOARD, ids: ["a"] });
      assertEquals([refused.refused, refused.content["code"]], [true, "not_allowed"], tool);
    }
    // Reading the card to learn whether it is folded is refused the same way.
    const reading = await call(gateway, scoped, "board_block_read", { board: BOARD, ids: ["a"] });
    assertEquals([reading.refused, reading.content["code"]], [true, "not_allowed"]);
    // A board the agent may use is folded as usual, and the board it may not use is untouched.
    const own = await call(gateway, scoped, "board_block_collapse", {
      board: OTHER_BOARD,
      ids: ["z"],
    });
    assertEquals(own.refused, false, JSON.stringify(own.content));
    assertEquals(server.board(BOARD)?.board.block("a")?.collapsed, false);
    assertEquals(server.board(OTHER_BOARD)?.board.block("z")?.collapsed, true);
  } finally {
    server.close();
  }
});

Deno.test("collapse agents: an agent that may only read cannot collapse or expand, and still reads", async () => {
  const { server, gateway, session } = setUp();
  try {
    await call(gateway, session("Planner"), "board_block_collapse", { board: BOARD, ids: ["b"] });
    const reader = session("Reader", { readOnly: true, boards: "all" });
    for (const tool of ["board_block_collapse", "board_block_expand"]) {
      const refused = await call(gateway, reader, tool, { board: BOARD, ids: ["a", "b"] });
      assertEquals([refused.refused, refused.content["code"]], [true, "not_allowed"], tool);
    }
    const [folded] = await read(gateway, reader, ["b"]);
    assertEquals([folded?.["collapsed"], folded?.["text"]], [true, "Text of b"]);
    assertEquals(server.board(BOARD)?.board.block("a")?.collapsed, false);
    assertEquals(server.board(BOARD)?.board.block("b")?.collapsed, true);
  } finally {
    server.close();
  }
});

Deno.test("collapse agents: a card locked in place is refused locked_block, the whole list with it, and nothing changes", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await call(gateway, agent, "board_block_collapse", { board: BOARD, ids: ["b"] });
    const refused = await call(gateway, agent, "board_block_collapse", {
      board: BOARD,
      ids: ["a", "locked"],
    });
    assertEquals([refused.refused, refused.content["code"]], [true, "locked_block"]);
    const expand = await call(gateway, agent, "board_block_expand", {
      board: BOARD,
      ids: ["b", "folded"],
    });
    assertEquals([expand.refused, expand.content["code"]], [true, "locked_block"]);
    const held = server.board(BOARD)?.board;
    assertEquals(held?.block("a")?.collapsed, false, "a refused list changes none");
    assertEquals(held?.block("b")?.collapsed, true);
    assertEquals(held?.block("locked")?.collapsed, false);
    assertEquals(held?.block("folded")?.collapsed, true);
  } finally {
    server.close();
  }
});

Deno.test("collapse agents: a card another agent holds is refused locked, naming the holder, and nothing changes", async () => {
  const { server, gateway, session } = setUp();
  try {
    const holder = session("Holder");
    const other = session("Other");
    // The first agent's collapse leaves its lock on the card while it works.
    await call(gateway, holder, "board_block_collapse", { board: BOARD, ids: ["a"] });
    const refused = await call(gateway, other, "board_block_expand", { board: BOARD, ids: ["a"] });
    assertEquals([refused.refused, refused.content["code"]], [true, "locked"]);
    const locks = refused.content["locks"];
    assert(Array.isArray(locks) && locks.length > 0, JSON.stringify(refused.content));
    assert(JSON.stringify(locks).includes("Holder"), "the holder is named");
    assertEquals(server.board(BOARD)?.board.block("a")?.collapsed, true);
    // Cards the holder does not hold fold for the other agent as usual.
    const free = await call(gateway, other, "board_block_collapse", { board: BOARD, ids: ["b"] });
    assertEquals(free.refused, false, JSON.stringify(free.content));
  } finally {
    server.close();
  }
});

Deno.test("collapse agents: hostile: bad ids are refused by name, and a card named like a property folds as any other", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    // A card that is not there refuses the whole list by name.
    const gone = await call(gateway, agent, "board_block_collapse", {
      board: BOARD,
      ids: ["a", "ghost"],
    });
    assertEquals([gone.refused, gone.content["code"]], [true, "missing"]);
    // Lists that are empty, repeat an id, are not lists or hold text that is not an id are refused.
    for (const ids of [[], ["a", "a"], "a", ["<script>"], [1], ["a".repeat(65)]]) {
      const refused = await call(gateway, agent, "board_block_collapse", { board: BOARD, ids });
      assert(refused.refused, JSON.stringify(ids));
    }
    assertEquals(server.board(BOARD)?.board.block("a")?.collapsed, false);
    // A card named like an inherited property folds and reads back as any other.
    await expectPrototypeUntouched(async () => {
      const done = await call(gateway, agent, "board_block_collapse", {
        board: BOARD,
        ids: ["constructor"],
      });
      assertEquals(done.refused, false, JSON.stringify(done.content));
      assertEquals((await read(gateway, agent, ["constructor"]))[0]?.["collapsed"], true);
    });
  } finally {
    server.close();
  }
});
