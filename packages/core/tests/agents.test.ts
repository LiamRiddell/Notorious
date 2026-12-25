import "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import {
  boolean,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  number,
  optional,
  ownField,
  read,
  type Schema,
  text,
  unknownValue,
} from "@notorious/validation";
import { CollaborationServer } from "@notorious/collaboration-server";
import { createRegistry, toolName } from "@notorious/commands";
import { Board } from "@notorious/model";
import {
  type Access,
  type AccessCheck,
  type AccessRequest,
  MCP_VERSIONS,
  type McpEndpoint,
  runShim,
} from "@notorious/mcp-gateway";
import { formatBlockLink, MAX_OPERATION_TEXT } from "@notorious/protocol";
import { FULL_ACCESS, inProcessConnect, startAgentEndpoint, tokenAccess } from "../src/agents.ts";
import { AgentApprovals } from "../src/agentApprovals.ts";
import { HISTORY_STAND_INS } from "./historyStandIns.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * A server with two empty boards, and the agent endpoint in front of it on a free port.
 */
function start(access?: AccessCheck, requestAccess?: AccessRequest) {
  const server = new CollaborationServer();
  server.openBoard(BOARD, Board.create());
  server.openBoard(OTHER, Board.create());
  // The vault commands an agent ran, as the core would have run them.
  const made: { command: string; input: unknown }[] = [];
  const endpoint = startAgentEndpoint({
    connect: inProcessConnect(server),
    boards: { list: () => [{ id: BOARD, name: "Trip" }, { id: OTHER, name: "Budget" }] },
    vault: (command, input) => {
      made.push({ command, input });
      return Promise.resolve({ entries: [], created: "9@1", board: null });
    },
    port: 0,
    // The history plugin's board commands, which its package declares and the app composes.
    registry: createRegistry([HISTORY_STAND_INS]),
    ...(access === undefined ? {} : { access }),
    ...(requestAccess === undefined ? {} : { requestAccess }),
  });
  const stop = async () => {
    await endpoint.close();
    server.close();
  };
  return { server, endpoint, stop, made };
}

/**
 * A minimal MCP client over HTTP, for driving the endpoint as an agent's client would.
 */
class Agent {
  session: string | null = null;
  #next = 1;

  constructor(readonly endpoint: McpEndpoint, readonly token: string | null = null) {}

  headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(this.token === null ? {} : { authorization: `Bearer ${this.token}` }),
      ...(this.session === null ? {} : { "mcp-session-id": this.session }),
      ...extra,
    };
  }

  async post(body: unknown): Promise<Response> {
    return await fetch(this.endpoint.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
  }

  async call(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const response = await this.post({ jsonrpc: "2.0", id: this.#next++, method, params });
    const started = response.headers.get("mcp-session-id");
    if (started !== null) this.session = started;
    return await response.json();
  }

  async initialize(name = "Research agent"): Promise<Record<string, unknown>> {
    const reply = await this.call("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name },
    });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }).then((response) =>
      response.body?.cancel()
    );
    return reply;
  }

  /**
   * Calls a tool and answers its result.
   */
  async tool(name: string, args: Record<string, unknown>): Promise<ToolReply> {
    const reply = await this.call("tools/call", { name, arguments: args });
    const sent = readAs(SENT_REPLY, reply["result"]);
    // A refusal of a tool with an output schema carries its fields in `_meta`, not beside the
    // text, so an official client does not check them against that schema.
    const structuredContent = sent.structuredContent ?? sent._meta?.["notorious/refusal"] ?? {};
    return readAs(TOOL_REPLY, { ...sent, structuredContent });
  }

  async end(): Promise<void> {
    await fetch(this.endpoint.url, { method: "DELETE", headers: this.headers() }).then((response) =>
      response.body?.cancel()
    );
  }
}

/**
 * Any text in an answer, as long as a test could need.
 */
const ANY_TEXT = text({ max: 10_000_000 });

/**
 * A tool call's result as the gateway sends it: its text, its structured content, and whether
 * it was refused.
 */
const TOOL_REPLY = fieldsOf({
  isError: optional(boolean()),
  content: list(fieldsOf({ text: ANY_TEXT }), { max: 100 }),
  structuredContent: dictionary(unknownValue(), { max: 1_000 }),
});

/**
 * A tool call's result as it is sent: a refusal of a tool with an output schema has no structured
 * content.
 */
const SENT_REPLY = fieldsOf({
  isError: optional(boolean()),
  content: list(fieldsOf({ text: ANY_TEXT }), { max: 100 }),
  structuredContent: optional(dictionary(unknownValue(), { max: 1_000 })),
  _meta: optional(dictionary(unknownValue(), { max: 100 })),
});

/**
 * A tool call's result, typed from its schema.
 */
type ToolReply = Infer<typeof TOOL_REPLY>;

/**
 * The tools a session is offered, as `tools/list` answers them.
 */
const TOOL_LIST = fieldsOf({
  tools: list(
    fieldsOf({
      name: ANY_TEXT,
      inputSchema: dictionary(unknownValue(), { max: 100 }),
      annotations: fieldsOf({ readOnlyHint: boolean() }),
    }),
    { max: 1_000 },
  ),
});

/**
 * Reads `value` through `schema`, failing the test with the field at fault.
 */
function readAs<Value>(schema: Schema<Value>, value: unknown): Value {
  return read(schema, value, "answer");
}

/**
 * The tools a session is offered, from its `tools/list` reply.
 */
function toolsOf(reply: Record<string, unknown>): Infer<typeof TOOL_LIST>["tools"] {
  return readAs(TOOL_LIST, reply["result"]).tools;
}

/**
 * A JSON-RPC error reply's code, or undefined when the reply is not an error.
 */
function errorCodeOf(reply: unknown): unknown {
  return ownField(ownField(reply, "error"), "code");
}

const note = (id: string) => ({
  board: BOARD,
  block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "2 x £640" },
});

Deno.test("agents: an agent starts a session and is offered every command as a tool", async () => {
  const { endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    const reply = await agent.initialize();
    assertEquals(ownField(reply["result"], "protocolVersion"), "2025-06-18");
    assert(agent.session !== null && /^[0-9a-f-]{36}$/.test(agent.session));
    const tools = toolsOf(await agent.call("tools/list"));
    const names = tools.map((tool) => tool.name);
    for (const command of createRegistry([HISTORY_STAND_INS]).list()) {
      // Window commands need a window and render commands a render runner, neither given here
      // (renderTool.test.ts offers them); app commands and view commands (the person's own
      // screen) are the person's alone, and so is a vault command marked for people only
      // (accepting an agent's work, #4026).
      const peopleOnly = command.kind === "vault" && command.peopleOnly !== undefined;
      const offered = command.kind !== "window" && command.kind !== "app" &&
        command.kind !== "view" && command.kind !== "render" && !peopleOnly;
      assertEquals(names.includes(toolName(command.name)), offered, command.name);
    }
    assert(names.includes("board_list") && names.includes("board_batch"));
    // Named here as well, so a mark that went missing from the command fails this test.
    assert(!names.includes("vault_thread_accept") && names.includes("vault_thread_discard"));
    const move = tools.find((tool) => tool.name === "board_block_move");
    const required = readAs(list(ANY_TEXT, { max: 100 }), move?.inputSchema["required"]);
    assertEquals(required.slice(0, 1), ["board"]);
    // An unknown version is answered with the newest the gateway speaks.
    const other = new Agent(endpoint);
    const answer = await other.call("initialize", {
      protocolVersion: "1999-01-01",
      clientInfo: {},
    });
    assertEquals(ownField(answer["result"], "protocolVersion"), MCP_VERSIONS[0]);
  } finally {
    await stop();
  }
});

/**
 * The board's recent changes as the agent reads them. Changes reach the agent's connection in a
 * batch about once per frame, so the activity is read again until it holds `count` changes, or
 * a second has passed and the test fails on what it holds.
 */
async function activityOf(agent: Agent, count: number): Promise<unknown[]> {
  const deadline = Date.now() + 1_000;
  while (true) {
    const activity = await agent.call("resources/read", {
      uri: `notorious://boards/${BOARD}/activity`,
    });
    const result = readAs(
      fieldsOf({ contents: list(fieldsOf({ text: ANY_TEXT }), { max: 10 }) }),
      activity["result"],
    );
    const contents: unknown = JSON.parse(result.contents[0]?.text ?? "");
    const changes = readAs(fieldsOf({ changes: list(unknownValue(), { max: 10_000 }) }), contents)
      .changes;
    if (changes.length >= count || Date.now() > deadline) return changes;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

Deno.test("agents: edits made through tools reach the board under the agent's own name", async () => {
  const { server, endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize("Research agent");
    const added = await agent.tool("board_block_add", { ...note("n1"), note: "start the trip" });
    assertEquals(added.isError, undefined, added.content[0]?.text);
    assertEquals(added.structuredContent, { seq: 1, created: ["n1"] });
    await agent.tool("board_block_move", { board: BOARD, id: "n1", x: 40, y: 50 });
    const read = await agent.tool("board_block_read", { board: BOARD, ids: ["n1"] });
    const blocks = fieldsOf({
      blocks: list(fieldsOf({ x: number({ min: -1e9, max: 1e9 }) }), { max: 10 }),
    });
    assertEquals(readAs(blocks, read.structuredContent).blocks[0]?.x, 40);
    assertEquals(server.board(BOARD)?.board.block("n1")?.text, "2 x £640");
    const listed = await agent.tool("board_list", {});
    const boards = fieldsOf({ boards: list(unknownValue(), { max: 100 }) });
    assertEquals(readAs(boards, listed.structuredContent).boards.length, 2);
    // The activity names the agent as the author, with its note of intent.
    const changes = await activityOf(agent, 1);
    assertEquals(changes[0], {
      seq: 1,
      author: "Research agent",
      blocks: ["n1"],
      note: "start the trip",
    });
    const undone = await agent.tool("board_history_undo", { board: BOARD });
    assertEquals(undone.isError, undefined);
    assertEquals(server.board(BOARD)?.board.block("n1")?.x, 0);
  } finally {
    await stop();
  }
});

/**
 * A batch entry that adds sticky number `index`.
 */
function addSticky(index: number) {
  const block = { id: `n${index}`, kind: "sticky", x: index * 10, y: 0, w: 220, h: 180 };
  return { command: "board.block.add", input: { block } };
}

Deno.test("agents: a batch is one change, all of its edits or none", async () => {
  const { server, endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize();
    const calls = Array.from({ length: 50 }, (_, index) => addSticky(index));
    const done = await agent.tool("board_batch", {
      board: BOARD,
      commands: calls,
      note: "lay out",
    });
    assertEquals(done.structuredContent["seq"], 1);
    // The answer names every block the batch added, all of them top-level.
    const created = readAs(
      fieldsOf({ created: list(text({ max: 64 }), { max: 100 }) }),
      done.structuredContent,
    );
    assertEquals(created.created, calls.map((call) => call.input.block.id));
    assertEquals(server.board(BOARD)?.board.blockCount, 50);
    // A good removal followed by a command that does not exist: neither happens.
    const remove = { command: "board.block.remove", input: { id: "n1" } };
    const fly = { command: "board.block.fly", input: {} };
    const bad = await agent.tool("board_batch", { board: BOARD, commands: [remove, fly] });
    assertEquals([bad.isError, bad.structuredContent["code"]], [true, "missing"]);
    assertEquals(server.board(BOARD)?.board.blockCount, 50);
  } finally {
    await stop();
  }
});

Deno.test("agents: copy a frame on one board and paste it on another, as tools", async () => {
  const { server, endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize();
    const frame = { id: "f1", kind: "frame", x: 0, y: 0, w: 600, h: 400, title: "Trip" };
    const sticky = { id: "s1", kind: "sticky", x: 40, y: 40, w: 220, h: 200, parent: "f1" };
    const away = { id: "s2", kind: "sticky", x: 300, y: 40, w: 220, h: 200, parent: "f1" };
    await agent.tool("board_batch", {
      board: BOARD,
      commands: [
        { command: "board.block.add", input: { block: frame } },
        { command: "board.block.add", input: { block: sticky } },
        { command: "board.block.add", input: { block: away } },
        { command: "board.connector.add", input: { id: "c1", from: "s1", to: "s2" } },
      ],
    });
    const copy = await agent.tool("board_blocks_copy", { board: BOARD, ids: ["f1"] });
    assertEquals(copy.isError, undefined);
    const fragment = copy.structuredContent["fragment"];
    assertEquals(ownField(fragment, "format"), "notorious.fragment");
    // Copying changes nothing; pasting on the other board adds the frame, both stickies and the
    // connector between them under new ids, as one change.
    assertEquals(server.board(BOARD)?.board.blockCount, 3);
    const pasted = await agent.tool("board_blocks_paste", {
      board: OTHER,
      fragment,
      at: { x: 1000, y: 1000 },
      note: "the same plan for the budget",
    });
    assertEquals(pasted.isError, undefined);
    const created = readAs(
      fieldsOf({ created: list(text({ max: 64 }), { max: 10 }) }),
      pasted.structuredContent,
    );
    assertEquals(created.created.length, 1);
    const other = present(server.board(OTHER)).board;
    assertEquals([other.blockCount, other.connectors().size], [3, 1]);
    assertEquals(other.block(present(created.created[0]))?.x, 700);
    assert(present(pasted.content[0]).text.includes("Added"));
    // A newer fragment is refused by name.
    const newer = await agent.tool("board_blocks_paste", {
      board: OTHER,
      fragment: { format: "notorious.fragment", vault: 3, version: 99 },
    });
    assertEquals([newer.isError, newer.structuredContent["code"]], [true, "newer_fragment"]);
    // A copy an earlier build made, before vault format 3, is refused by name.
    const older = await agent.tool("board_blocks_paste", {
      board: OTHER,
      fragment: JSON.parse(JSON.stringify(fragment).replace('"vault":3,', "")),
    });
    assertEquals([older.isError, older.structuredContent["code"]], [true, "older_fragment"]);
    const missing = await agent.tool("board_blocks_copy", { board: BOARD, ids: ["nowhere"] });
    assertEquals([missing.isError, missing.structuredContent["code"]], [true, "missing"]);
  } finally {
    await stop();
  }
});

Deno.test("agents: an edit session groups an agent's typing into one undo", async () => {
  const { server, endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize();
    await agent.tool("board_block_add", note("n1"));
    // Three edits of one session, two as tools and one in a batch, undone as one change.
    const type = (at: number, text: string) =>
      agent.tool("board_text_insert", { board: BOARD, id: "n1", at, text, editSession: "e-1" });
    assertEquals((await type(8, " each")).isError, undefined);
    assertEquals((await type(13, "!")).isError, undefined);
    const batched = await agent.tool("board_batch", {
      board: BOARD,
      commands: [{ command: "board.text.insert", input: { id: "n1", at: 14, text: "?" } }],
      editSession: "e-1",
    });
    assertEquals(batched.isError, undefined);
    assertEquals(server.board(BOARD)?.board.block("n1")?.text, "2 x £640 each!?");
    await agent.tool("board_history_undo", { board: BOARD });
    assertEquals(server.board(BOARD)?.board.block("n1")?.text, "2 x £640");
    const refused: [string, Record<string, unknown>, string][] = [
      [
        "board_text_insert",
        { board: BOARD, id: "n1", at: 0, text: "x", editSession: "__proto__" },
        "editSession",
      ],
      ["board_text_insert", {
        board: BOARD,
        id: "n1",
        at: 0,
        text: "x",
        editSession: "e".repeat(65),
      }, "editSession"],
      ["board_block_read", { board: BOARD, editSession: "e-1" }, `unexpected field "editSession"`],
    ];
    for (const [tool, args, words] of refused) {
      const reply = await agent.tool(tool, args);
      assertEquals(reply.isError, true, tool);
      assert(present(reply.content[0]).text.includes(words), reply.content[0]?.text);
    }
  } finally {
    await stop();
  }
});

Deno.test("agents: locks come back as structured refusals naming the holder", async () => {
  const { endpoint, stop } = start();
  try {
    const first = new Agent(endpoint);
    const second = new Agent(endpoint);
    await first.initialize("Planner");
    await second.initialize("Writer");
    await first.tool("board_block_add", note("n1"));
    assertEquals(
      (await first.tool("board_lock_acquire", { board: BOARD, blocks: ["n1"] })).isError,
      undefined,
    );
    const blocked = await second.tool("board_block_move", { board: BOARD, id: "n1", x: 1, y: 1 });
    assertEquals(blocked.isError, true);
    assertEquals(blocked.structuredContent["code"], "locked");
    const held = fieldsOf({
      locks: list(
        fieldsOf({
          holder: fieldsOf({ name: ANY_TEXT }),
          expires: number({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        }),
        { max: 100 },
      ),
    });
    const [lock] = readAs(held, blocked.structuredContent).locks;
    assertEquals(lock?.holder.name, "Planner");
    assert(present(lock).expires > Date.now(), "an agent's lock is a lease with an end");
    const taken = await second.tool("board_lock_acquire", { board: BOARD, blocks: ["n1"] });
    assertEquals(taken.structuredContent["code"], "locked");
    // The holder disconnects with the lock held: ending its session releases it.
    await first.end();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const moved = await second.tool("board_block_move", { board: BOARD, id: "n1", x: 1, y: 1 });
    assertEquals(moved.isError, undefined, moved.content[0]?.text);
  } finally {
    await stop();
  }
});

Deno.test("agents: an editing lease refuses another writer's change and ends with board_block_edit_end", async () => {
  const { endpoint, stop } = start();
  try {
    const first = new Agent(endpoint);
    const second = new Agent(endpoint);
    await first.initialize("Planner");
    await second.initialize("Writer");
    await first.tool("board_block_add", note("n1"));
    const begun = await first.tool("board_block_edit_begin", { board: BOARD, id: "n1" });
    assertEquals(begun.isError, undefined, begun.content[0]?.text);
    const blocked = await second.tool("board_block_move", { board: BOARD, id: "n1", x: 1, y: 1 });
    assertEquals(blocked.structuredContent["code"], "locked");
    const taken = await second.tool("board_block_edit_begin", { board: BOARD, id: "n1" });
    assertEquals(taken.structuredContent["code"], "locked");
    assert(
      present(taken.content[0]).text.includes("Planner is editing this"),
      taken.content[0]?.text,
    );
    // Hostile ids are refused by the tool's schema or as a block that is not there.
    for (const id of ["__proto__", "constructor", "no such", ""]) {
      const refused = await second.tool("board_block_edit_begin", { board: BOARD, id });
      assertEquals(refused.isError, true, id);
    }
    const ended = await first.tool("board_block_edit_end", { board: BOARD, id: "n1" });
    assertEquals(ended.isError, undefined, ended.content[0]?.text);
    const moved = await second.tool("board_block_move", { board: BOARD, id: "n1", x: 1, y: 1 });
    assertEquals(moved.isError, undefined, moved.content[0]?.text);
  } finally {
    await stop();
  }
});

Deno.test("agents: hostile: bad input comes back as a refusal the agent can correct", async () => {
  const { server, endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize();
    const cases: [string, Record<string, unknown>, string][] = [
      ["board_block_move", { board: BOARD, id: "n1", x: 0, y: 0, z: 1 }, `unexpected field "z"`],
      ["board_block_move", { board: BOARD, id: "n1", x: "0", y: 0 }, "arguments.x"],
      ["board_block_move", { board: "../../etc", id: "n1", x: 0, y: 0 }, "board"],
      ["board_text_insert", {
        board: BOARD,
        id: "n1",
        at: 0,
        text: "x".repeat(MAX_OPERATION_TEXT + 1),
      }, "at most"],
      ["board_block_add", { ...note("a b") }, "arguments.block.id"],
      ["board_block_read", { board: BOARD, note: "no notes on reads" }, `unexpected field "note"`],
      ["board_block_move", { board: BOARD, id: "gone", x: 0, y: 0 }, "no block gone"],
    ];
    for (const [tool, args, words] of cases) {
      const reply = await agent.tool(tool, args);
      assertEquals(reply.isError, true, tool);
      assert(present(reply.content[0]).text.includes(words), reply.content[0]?.text);
    }
    // Prototype words as a field are refused; as a tool name, they name no tool.
    for (const word of PROTOTYPE_WORDS) {
      const hostile = JSON.parse(
        `{"board": "${BOARD}", "id": "n1", "x": 0, "y": 0, ${JSON.stringify(word)}: 1}`,
      );
      assertEquals((await agent.tool("board_block_move", hostile)).isError, true, word);
      const unknown = await agent.call("tools/call", { name: word, arguments: {} });
      assertEquals(errorCodeOf(unknown), -32602, word);
    }
    assertEquals(server.board(BOARD)?.board.blockCount, 0);
    assertEquals(Reflect.get({}, "constructor"), Object, "the prototype is untouched");
  } finally {
    await stop();
  }
});

Deno.test("agents: an agent outside its scope is refused, and a read-only one cannot write", async () => {
  const tokens = new Map<string, Access>([
    ["one-board", { name: "Scoped", scope: { readOnly: false, boards: [BOARD] } }],
    ["reader", { name: "Reader", scope: { readOnly: true, boards: "all" } }],
  ]);
  const { endpoint, stop } = start(tokenAccess(tokens));
  try {
    const anonymous = new Agent(endpoint);
    const refused = await anonymous.post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });
    assertEquals(refused.status, 401);
    await refused.body?.cancel();
    const scoped = new Agent(endpoint, "one-board");
    await scoped.initialize("Claims to be someone else");
    const outside = await scoped.tool("board_block_add", { ...note("n1"), board: OTHER });
    assertEquals(outside.structuredContent["code"], "not_allowed");
    const listed = await scoped.tool("board_list", {});
    assertEquals(listed.structuredContent["boards"], [{ id: BOARD, name: "Trip" }]);
    const added = await scoped.tool("board_block_add", note("n1"));
    assertEquals(added.isError, undefined);
    // A read-only agent is refused every write, and is offered only reads.
    const reader = new Agent(endpoint, "reader");
    await reader.initialize();
    const write = await reader.tool("board_block_move", { board: BOARD, id: "n1", x: 1, y: 1 });
    assertEquals(write.structuredContent["code"], "not_allowed");
    const tools = toolsOf(await reader.call("tools/list"));
    assert(tools.every((tool) => tool.annotations.readOnlyHint), "a reader sees only reads");
    // A session answers only to the token that started it.
    const thief = new Agent(endpoint, "reader");
    thief.session = scoped.session;
    const stolen = await thief.post({ jsonrpc: "2.0", id: 9, method: "tools/list" });
    assertEquals(stolen.status, 403);
    await stolen.body?.cancel();
  } finally {
    await stop();
  }
});

Deno.test("agents: an agent selects blocks with the selection tools, as its own presence", async () => {
  const tokens = new Map<string, Access>([
    ["full", FULL_ACCESS],
    ["one-board", { name: "Scoped", scope: { readOnly: false, boards: [OTHER] } }],
    ["reader", { name: "Reader", scope: { readOnly: true, boards: "all" } }],
  ]);
  const { server, endpoint, stop } = start(tokenAccess(tokens));
  try {
    const agent = new Agent(endpoint, "full");
    await agent.initialize();
    for (const id of ["n1", "n2"]) await agent.tool("board_block_add", note(id));
    const set = await agent.tool("board_selection_set", { board: BOARD, ids: ["n1", "gone"] });
    assertEquals(set.isError, undefined);
    assertEquals(set.structuredContent, { selection: ["n1"], dropped: ["gone"], note: null });
    const all = await agent.tool("board_selection_all", { board: BOARD });
    assertEquals(
      [...readAs(list(ANY_TEXT, { max: 10 }), all.structuredContent["selection"])].sort(),
      [
        "n1",
        "n2",
      ],
    );
    // A frame scope that is not a frame is refused by name.
    // An area selects as a marquee does; a mode that is not one is refused (#162).
    const area = await agent.tool("board_selection_area", {
      board: BOARD,
      x: -10,
      y: -10,
      w: 2_000,
      h: 2_000,
      mode: "precise",
    });
    assertEquals(
      readAs(list(ANY_TEXT, { max: 10 }), area.structuredContent["selection"]).length,
      2,
    );
    const fuzzy = await agent.tool("board_selection_area", {
      board: BOARD,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      mode: "fuzzy",
    });
    assertEquals(fuzzy.isError, true);
    // Filtering by a kind the selection lacks keeps it and says so (#56).
    const filtered = await agent.tool("board_selection_filter", { board: BOARD, kind: "sticky" });
    assertEquals(filtered.structuredContent["note"], "There are no stickies in the selection");
    const kept = await agent.tool("board_selection_filter", { board: BOARD, kind: "note" });
    assertEquals(
      readAs(list(ANY_TEXT, { max: 10 }), kept.structuredContent["selection"]).length,
      2,
    );
    const hologram = await agent.tool("board_selection_filter", { board: BOARD, kind: "hologram" });
    assertEquals(hologram.isError, true);
    const scope = await agent.tool("board_selection_all", { board: BOARD, scope: "n1" });
    assertEquals(scope.structuredContent["code"], "invalid");
    // More ids than presence carries are refused naming the field.
    const ids = Array.from({ length: 10_001 }, (_, at) => `b${at}`);
    const many = await agent.tool("board_selection_set", { board: BOARD, ids });
    assertEquals(many.isError, true);
    // An agent out of scope is refused; a read-only one may select, since selecting changes no
    // board data.
    const scoped = new Agent(endpoint, "one-board");
    await scoped.initialize();
    const outside = await scoped.tool("board_selection_set", { board: BOARD, ids: ["n1"] });
    assertEquals(outside.structuredContent["code"], "not_allowed");
    const reader = new Agent(endpoint, "reader");
    await reader.initialize();
    const read = await reader.tool("board_selection_set", { board: BOARD, ids: ["n2"] });
    assertEquals(read.structuredContent["selection"], ["n2"]);
    assertEquals(server.board(BOARD)?.board.blockCount, 2);
  } finally {
    await stop();
  }
});

Deno.test("agents: the endpoint refuses web pages, strangers and malformed requests", async () => {
  const { endpoint, stop } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize();
    const send = async (
      options: RequestInit & { headers?: Record<string, string> },
      url = endpoint.url,
    ) => {
      const response = await fetch(url, options);
      await response.body?.cancel();
      return response.status;
    };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
    // Each case changes one thing about a good request and names the status it must get.
    const cases: [string, string, Record<string, string>, string, number][] = [
      ["a good request", "POST", {}, body, 200],
      ["a page from another site", "POST", { origin: "https://evil.example" }, body, 403],
      ["a page on this computer", "POST", { origin: "http://localhost:6274" }, body, 200],
      ["a body that is not JSON by type", "POST", { "content-type": "text/plain" }, body, 415],
      ["a session that has ended", "POST", { "mcp-session-id": "gone" }, body, 404],
      ["a body over the limit", "POST", {}, "x".repeat(5 * 1024 * 1024), 413],
      ["a method MCP does not use", "PUT", {}, body, 405],
      ["a stream nobody can read", "GET", { accept: "text/html" }, "", 406],
    ];
    for (const [what, method, headers, payload, status] of cases) {
      const options = { method, headers: agent.headers(headers) };
      assertEquals(
        await send(method === "GET" ? options : { ...options, body: payload }),
        status,
        what,
      );
    }
    assertEquals(
      await send({ method: "POST", headers: agent.headers(), body }, `${endpoint.url}/x`),
      404,
    );
    // Malformed JSON-RPC is answered in JSON-RPC: a parse error, and a refused batch.
    const notJson = await fetch(endpoint.url, {
      method: "POST",
      headers: agent.headers(),
      body: "{",
    });
    assertEquals(errorCodeOf(await notJson.json()), -32700);
    const batch = await fetch(endpoint.url, {
      method: "POST",
      headers: agent.headers(),
      body: `[${body}]`,
    });
    assertEquals(errorCodeOf(await batch.json()), -32600);
  } finally {
    await stop();
  }
});

Deno.test("agents: a subscription delivers which blocks changed, so the agent rereads only those", async () => {
  const { endpoint, stop } = start();
  try {
    const watcher = new Agent(endpoint);
    const writer = new Agent(endpoint);
    await watcher.initialize("Watcher");
    await writer.initialize("Writer");
    const uri = `notorious://boards/${BOARD}`;
    const subscribed = await watcher.call("resources/subscribe", { uri });
    assertEquals(subscribed["result"], {});
    const events = await fetch(endpoint.url, {
      headers: watcher.headers({ accept: "text/event-stream" }),
    });
    const reader = present(events.body).pipeThrough(new TextDecoderStream()).getReader();
    // Another agent's edit arrives on the watcher's stream as a list of blocks touched.
    await writer.tool("board_block_add", note("n1"));
    let text = "";
    while (!text.includes("notifications/resources/updated")) {
      text += (await reader.read()).value ?? "";
    }
    const message = JSON.parse(text.slice(text.indexOf("data: ") + 6).split("\n")[0] ?? "");
    assertEquals(message.params.uri, uri);
    assertEquals(message.params._meta["notorious/blocks"], ["n1"]);
    await reader.cancel();
    const listing = fieldsOf({ resources: list(fieldsOf({ uri: ANY_TEXT }), { max: 1_000 }) });
    const resources = readAs(listing, (await watcher.call("resources/list"))["result"]).resources;
    assert(resources.some((resource) => resource.uri === uri));
    const missing = await watcher.call("resources/read", {
      uri: "notorious://boards/../../secrets",
    });
    assertEquals(errorCodeOf(missing), -32002);
  } finally {
    await stop();
  }
});

Deno.test("agents: a block link reads just the blocks it names (#225)", async () => {
  const { stop, endpoint } = start();
  try {
    const agent = new Agent(endpoint);
    await agent.initialize("Research agent");
    await agent.tool("board_block_add", note("n1"));
    await agent.tool("board_block_add", note("n2"));
    const reply = await agent.call("resources/read", {
      uri: formatBlockLink(BOARD, ["n2"]),
    });
    const result = readAs(
      fieldsOf({ contents: list(fieldsOf({ text: ANY_TEXT }), { max: 10 }) }),
      reply["result"],
    );
    const contents: unknown = JSON.parse(result.contents[0]?.text ?? "");
    const ids = readAs(
      fieldsOf({ blocks: list(fieldsOf({ id: ANY_TEXT }), { max: 10 }) }),
      contents,
    )
      .blocks.map((block) => block.id);
    assertEquals(ids, ["n2"]);
    // A link with a dot segment or a look-alike character is no address.
    for (
      const uri of [`notorious://boards/${BOARD}/blocks/../n1`, `${formatBlockLink(BOARD, ["n1"])}​`]
    ) {
      assertEquals(errorCodeOf(await agent.call("resources/read", { uri })), -32002, uri);
    }
  } finally {
    await stop();
  }
});

Deno.test("agents: a busy agent is slowed by its own budget, not the others'", async () => {
  const { endpoint, stop } = start();
  try {
    const busy = new Agent(endpoint);
    const calm = new Agent(endpoint);
    await busy.initialize();
    await calm.initialize();
    let limited: ToolReply | undefined;
    for (let call = 0; call < 200 && limited === undefined; call++) {
      const reply = await busy.tool("board_list", {});
      if (reply.isError === true) limited = reply;
    }
    assertEquals(limited?.structuredContent["code"], "rate_limited");
    const wait = fieldsOf({ retryAfter: number({ min: 0, max: 3_600_000 }) });
    assert(readAs(wait, limited?.structuredContent).retryAfter > 0);
    assertEquals((await calm.tool("board_list", {})).isError, undefined);
  } finally {
    await stop();
  }
});

Deno.test("agents: the stdio shim carries a whole session over standard input and output", async () => {
  const { endpoint, stop } = start();
  try {
    const lines = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", clientInfo: { name: "stdio" } },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "board_block_add", arguments: note("n1") },
      },
    ];
    // Standard input is one message per line; standard output collects the replies.
    const input = new Blob(lines.map((line) => `${JSON.stringify(line)}\n`)).stream();
    const chunks: string[] = [];
    const output = new WritableStream<Uint8Array>({
      write: (chunk) => void chunks.push(new TextDecoder().decode(chunk)),
    });
    await runShim({ url: endpoint.url, token: null, input, output });
    const replies = chunks.join("").trim().split("\n").map((line) => JSON.parse(line));
    assertEquals(replies.map((reply) => reply.id), [1, 2]);
    assertEquals(replies[1].result.structuredContent, { seq: 1, created: ["n1"] });
  } finally {
    await stop();
  }
});

Deno.test("agents: full access is the default on a person's own computer", () => {
  assertEquals(FULL_ACCESS.scope, { readOnly: false, boards: "all" });
  const check = tokenAccess(new Map([["t", FULL_ACCESS]]));
  assertEquals(check("t", { name: "Agent" }), FULL_ACCESS);
  for (const token of [null, "", "x", "__proto__", "constructor"]) {
    assertEquals(check(token, { name: "Agent" }), null);
  }
});

Deno.test("agents: an agent scoped to the whole vault makes boards; a scoped one cannot", async () => {
  const tokens = new Map<string, Access>([
    ["vault", { name: "Planner", scope: { readOnly: false, boards: "all" } }],
    ["one-board", { name: "Scoped", scope: { readOnly: false, boards: [BOARD] } }],
  ]);
  const { endpoint, stop, made } = start(tokenAccess(tokens));
  try {
    const planner = new Agent(endpoint, "vault");
    await planner.initialize();
    const created = await planner.tool("vault_board_create", { name: "Japan trip", parent: "1@1" });
    assertEquals(created.isError, undefined, created.content[0]?.text);
    assertEquals(made, [{
      command: "vault.board.create",
      input: { name: "Japan trip", parent: "1@1" },
    }]);
    // A board with no parent project is refused by name, and nothing reaches the core.
    const loose = await planner.tool("vault_board_create", { name: "Loose" });
    assertEquals(loose.isError, true);
    assertEquals(loose.structuredContent["code"], "invalid");
    assertEquals(loose.structuredContent["message"], 'arguments: missing field "parent"');
    assertEquals(made.length, 1);
    const bad = await planner.tool("vault_board_create", { name: "x", parent: "../.." });
    assertEquals(bad.structuredContent["code"], "invalid");
    // An agent scoped to one board is neither offered vault tools nor allowed to run them.
    const scoped = new Agent(endpoint, "one-board");
    await scoped.initialize();
    const refused = await scoped.tool("vault_board_create", { name: "Sneaky" });
    assertEquals(refused.structuredContent["code"], "not_allowed");
    // Storing a picture changes no board or tree entry, restoring a board, or undoing an author's
    // changes on it, changes one board, and searching reads the boards its scope reaches, so those
    // are offered (ADR-0117, ADR-0244, ADR-0245, ADR-0149).
    const tools = toolsOf(await scoped.call("tools/list"));
    const reaching = tools.filter((tool) =>
      tool.name.startsWith("vault_") || tool.name.startsWith("app_")
    );
    assertEquals(reaching.map((tool) => tool.name), [
      "vault_board_changed_list",
      "vault_board_restore",
      "vault_board_restore_plan",
      "vault_board_writer_undo",
      "vault_board_writer_undo_plan",
      // An agent reads and edits a block's content through the block, on the boards its scope holds
      // (#1677, #2121); the content tools are listed for it as the other vault tools are.
      "vault_content_add",
      "vault_content_read",
      "vault_file_store",
      "vault_image_store",
      "vault_search",
    ]);
    assertEquals(made.length, 1);
  } finally {
    await stop();
  }
});

Deno.test("agents: an access check that waits holds the agent, which then works only in its scope", async () => {
  // A check that waits for the test to decide, as a host's check may wait on anything.
  const decisions: ((access: Access | null) => void)[] = [];
  const { endpoint, stop } = start(() => new Promise((decide) => decisions.push(decide)));
  try {
    const agent = new Agent(endpoint);
    const connecting = agent.initialize("Research agent");
    // The agent's initialize is held: nothing answers until the check does.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(decisions.length, 1);
    decisions[0]?.({ name: "Research agent", scope: { readOnly: false, boards: [BOARD] } });
    await connecting;
    assert(agent.session !== null, "the session starts once allowed");
    const inside = await agent.tool("board_block_add", note("n1"));
    assertEquals(inside.isError, undefined);
    const outside = await agent.tool("board_block_add", { ...note("n2"), board: OTHER });
    assertEquals(outside.structuredContent["code"], "not_allowed");
    await agent.end();
    // A second agent the check turns down is told so.
    const refused = new Agent(endpoint);
    const held = refused.post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "Stranger" } },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    decisions[1]?.(null);
    const response = await held;
    assertEquals(response.status, 401);
    await response.body?.cancel();
  } finally {
    for (const decide of decisions) decide(null);
    await stop();
  }
});

Deno.test("agents: a connected agent asks for more, the person allows it, and its tools grow", async () => {
  const approvals = new AgentApprovals({
    vault: () => "01JB8Q00000000000000000VLT",
    scope: (reach, target) =>
      reach === "board" && target === BOARD
        ? { readOnly: false, boards: [BOARD] }
        : reach === "vault"
        ? { readOnly: false, boards: "all" }
        : null,
    changed: () => {},
    newId: () => "request-0",
  });
  const { endpoint, stop } = start(
    () => ({ name: "Research agent", scope: { readOnly: false, boards: [BOARD] } }),
    (agent, reason) => approvals.widen(agent, reason),
  );
  try {
    const agent = new Agent(endpoint);
    await agent.initialize("Research agent");
    const before = await agent.call("tools/list");
    const names = (reply: Record<string, unknown>) => toolsOf(reply).map((tool) => tool.name);
    assert(names(before).includes("access_request"));
    const outside = await agent.tool("board_block_add", { ...note("n1"), board: OTHER });
    assertEquals(outside.structuredContent["code"], "not_allowed");
    // The agent asks; the person sees why and allows the whole vault.
    const asking = agent.tool("access_request", { reason: "To add notes to Budget" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(approvals.list()[0]?.wider, { has: "board", reason: "To add notes to Budget" });
    await approvals.answer("request-0", {
      allow: true,
      reach: "vault",
      board: null,
      project: null,
      remember: false,
    });
    assertEquals((await asking).structuredContent, { readOnly: false, boards: "all" });
    const inside = await agent.tool("board_block_add", { ...note("n1"), board: OTHER });
    assertEquals(inside.isError, undefined, "the other board is in reach now");
    assert(!names(await agent.call("tools/list")).includes("access_request"));
    await agent.end();
  } finally {
    approvals.refuseAll();
    await stop();
  }
});
