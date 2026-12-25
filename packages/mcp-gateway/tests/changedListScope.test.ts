/**
 * @module
 * Asking what others changed on a board through MCP (#4348, ADR-0712): an agent is offered
 * `vault_board_changed_list` for the boards in its scope, also when it may only read; a board
 * outside the scope never reaches the host; and the answer is told in full to a client that reads
 * only its text, as to one that reads the schema.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type ChangedPage,
  type ChangedWriter,
  inProcessPair,
  type Transport,
} from "@notorious/protocol";
import { CHANGED_LIST_ANSWER } from "@notorious/commands";
import { AgentSession, McpGateway, type RunnerScope, type Scope } from "../module.ts";
import { historyRegistry } from "./historyStandIns.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";
const TOOL = "vault_board_changed_list";
const POINT = { heads: ["4@12"], at: 1_700_000_000_000 };
const SAM: ChangedWriter = { kind: "person", name: "Sam" };

/**
 * The page the host answers: one sticky Sam added, and the point the board is at now.
 */
const PAGE: ChangedPage = {
  rows: [{
    id: "block:s1:person:Sam",
    writer: SAM,
    of: "block",
    item: "s1",
    kinds: ["added"],
    at: 1_700_000_000_500,
    note: null,
  }],
  total: 1,
  writers: [{ writer: SAM, rows: 1 }],
  point: { heads: ["9@12"], at: 1_700_000_001_000 },
  unplaced: 0,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board server that refuses every request: these tests only follow what reaches the host.
 */
function quietServer(): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    server.send({ type: "refused", id, code: "invalid", message: "", locks: [], retryAfter: null });
  });
  return client;
}

/**
 * What the host was asked, and by which name the agent signs.
 */
interface Asked {
  readonly command: string;
  readonly input: unknown;
  readonly name: string | undefined;
}

/**
 * A gateway whose host answers `PAGE` and records what it was asked, and a session with `scope`.
 */
function setUp(scope: Scope) {
  const asked: Asked[] = [];
  const gateway = new McpGateway({
    registry: historyRegistry(),
    boards: { list: () => [{ id: BOARD, name: "Trip" }, { id: OTHER, name: "Other" }] },
    connect: () => quietServer(),
    vault: (command, input, _vault, _agent, runner?: RunnerScope | null) => {
      asked.push({ command, input, name: runner?.name });
      return Promise.resolve(PAGE);
    },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, asked };
}

let nextId = 10;

async function request(
  gateway: McpGateway,
  session: AgentSession,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method, params },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  return isRecord(result) ? result : {};
}

/**
 * Asks for the changes with `args`: whether it was refused, its structured answer and its text.
 */
async function lists(gateway: McpGateway, session: AgentSession, args: unknown) {
  const result = await request(gateway, session, "tools/call", { name: TOOL, arguments: args });
  const content = Array.isArray(result["content"]) ? result["content"] : [];
  const structured = result["structuredContent"];
  return {
    refused: result["isError"] === true,
    structured,
    code: isRecord(structured) ? structured["code"] : undefined,
    text: content.map((each) => isRecord(each) ? String(each["text"]) : "").join(""),
  };
}

Deno.test("changed list over MCP: an agent that may only read its board is offered the list and may ask", async () => {
  const { gateway, session, asked } = setUp({ readOnly: true, boards: [BOARD] });
  const { tools } = await request(gateway, session, "tools/list", {});
  const tool = (Array.isArray(tools) ? tools : []).find((each) =>
    isRecord(each) && each["name"] === TOOL
  );
  assert(isRecord(tool), "the tool is offered");
  assert(isRecord(tool["outputSchema"]), "and says what it answers");
  const input = { board: BOARD, point: POINT };
  assertEquals((await lists(gateway, session, input)).refused, false);
  assertEquals(asked, [{ command: "vault.board.changed.list", input, name: "Research" }]);
  assertEquals(
    session.writeBudget?.spent(session.writeSpender).conversation,
    0,
    "a read spends nothing an agent may write",
  );
  await gateway.closeAll();
});

Deno.test("changed list over MCP: the text holds the rows and the new point, as the structured answer does", async () => {
  const { gateway, session } = setUp({ readOnly: true, boards: [BOARD] });
  const answer = await lists(gateway, session, { board: BOARD, point: POINT });
  assertEquals(CHANGED_LIST_ANSWER.read(answer.structured, "answer"), { value: PAGE });
  assertEquals(CHANGED_LIST_ANSWER.read(JSON.parse(answer.text), "text"), { value: PAGE });
  await gateway.closeAll();
});

Deno.test("changed list over MCP: a command that writes still says it is done", async () => {
  const { gateway, session } = setUp({ readOnly: false, boards: [BOARD] });
  const result = await request(gateway, session, "tools/call", {
    name: "vault_board_writer_undo",
    arguments: { board: BOARD, kind: "agent", name: "Research", since: 0 },
  });
  assertEquals(result["content"], [{ type: "text", text: "Done." }]);
  await gateway.closeAll();
});

Deno.test("changed list over MCP: a board outside the scope is refused as one that is no board, and the host never asked", async () => {
  const { gateway, session, asked } = setUp({ readOnly: false, boards: [BOARD] });
  const never = "01JB8Q00000000000000000N0N";
  const outside = await lists(gateway, session, { board: OTHER, point: POINT });
  const missing = await lists(gateway, session, { board: never, point: POINT });
  assertEquals([outside.refused, outside.code], [true, "not_allowed"]);
  assertEquals(outside.text.replaceAll(OTHER, "<id>"), missing.text.replaceAll(never, "<id>"));
  assertStringIncludes(outside.text, OTHER);
  assert(!outside.text.includes("Other"), "the board's name is not told");
  const none = setUp({ readOnly: false, boards: [] });
  const refused = await lists(none.gateway, none.session, { board: BOARD });
  assertEquals(refused.code, "not_allowed");
  assertEquals([asked, none.asked], [[], []]);
  await gateway.closeAll();
  await none.gateway.closeAll();
});

Deno.test("changed list over MCP: hostile boards and points are refused before the host", async () => {
  const { gateway, session, asked } = setUp({ readOnly: false, boards: "all" });
  const hostile: unknown[] = [
    { board: "<script>alert(1)</script>" },
    { board: BOARD.toLowerCase() },
    { board: `${BOARD}0` },
    { board: BOARD, point: "now" },
    { board: BOARD, point: { heads: [], at: 0 } },
    { board: BOARD, point: { heads: ["<script>"], at: 0 } },
    { board: BOARD, point: { ...POINT, more: 1 } },
    { board: BOARD, point: POINT, count: 201 },
    { board: BOARD, point: POINT, from: -1 },
    ...PROTOTYPE_WORDS.map((word) => ({ board: word })),
    ...PROTOTYPE_WORDS.map((word) => ({ board: BOARD, point: { heads: [word], at: 0 } })),
  ];
  for (const args of hostile) {
    assertEquals((await lists(gateway, session, args)).refused, true, JSON.stringify(args));
  }
  assertEquals(asked, []);
  await gateway.closeAll();
});
