/**
 * Undoing one author's changes on a board through MCP (#456, ADR-0245): an agent whose scope
 * reaches one board is offered `vault_board_writer_undo` and `vault_board_writer_undo_plan` for
 * that board alone, an agent that may only read can plan but not undo, and a board outside the
 * scope, or a name that is no board, never reaches the host.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope } from "../module.ts";
import { historyRegistry } from "./historyStandIns.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";
const WHO = { kind: "agent", name: "Research" };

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
 * A gateway that records each vault command it is asked to run, and a session with `scope`.
 */
function setUp(scope: Scope) {
  const ran: { command: string; input: unknown }[] = [];
  const gateway = new McpGateway({
    registry: historyRegistry(),
    boards: { list: () => [{ id: BOARD, name: "Trip" }, { id: OTHER, name: "Other" }] },
    connect: () => quietServer(),
    vault: (command, input) => {
      ran.push({ command, input });
      return Promise.resolve({ board: BOARD });
    },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, ran };
}

let nextId = 10;

async function call(gateway: McpGateway, session: AgentSession, name: string, args: unknown) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  if (!isRecord(result)) return {};
  const content = result["structuredContent"];
  return {
    ...(result["isError"] === true ? { isError: true } : {}),
    ...(isRecord(content) ? { structuredContent: content } : {}),
  };
}

async function toolNames(gateway: McpGateway, session: AgentSession): Promise<string[]> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/list", params: {} },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const tools = isRecord(result) && Array.isArray(result["tools"]) ? result["tools"] : [];
  return tools.flatMap((tool) =>
    isRecord(tool) && typeof tool["name"] === "string" ? [tool["name"]] : []
  );
}

Deno.test("author undo over MCP: an agent scoped to one board undoes on that board and no other", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] });
  // Both tools are offered for the board in scope.
  const names = await toolNames(gateway, session);
  assert(
    names.includes("vault_board_writer_undo") && names.includes("vault_board_writer_undo_plan"),
  );
  assert(!names.includes("vault_board_create"));
  const done = await call(gateway, session, "vault_board_writer_undo", {
    board: BOARD,
    ...WHO,
    since: 1_700_000_000_000,
  });
  assertEquals(done.isError, undefined);
  assertEquals(ran.map((each) => each.command), ["vault.board.writer.undo"]);
  const outside = await call(gateway, session, "vault_board_writer_undo", {
    board: OTHER,
    ...WHO,
    since: 0,
  });
  assertEquals(outside.isError, true);
  assertEquals(outside.structuredContent?.["code"], "not_allowed");
  const planOutside = await call(gateway, session, "vault_board_writer_undo_plan", {
    board: OTHER,
    ...WHO,
    since: 0,
  });
  assertEquals(planOutside.structuredContent?.["code"], "not_allowed");
  assertEquals(ran.length, 1, "the host was never asked about a board outside the scope");
  await gateway.closeAll();
});

Deno.test("author undo over MCP: an agent that may only read can plan, and cannot undo", async () => {
  const { gateway, session, ran } = setUp({ readOnly: true, boards: [BOARD] });
  const planned = await call(gateway, session, "vault_board_writer_undo_plan", {
    board: BOARD,
    ...WHO,
    since: 1_700_000_000_000,
  });
  assertEquals(planned.isError, undefined);
  const refused = await call(gateway, session, "vault_board_writer_undo", {
    board: BOARD,
    ...WHO,
    since: 0,
  });
  assertEquals(refused.isError, true);
  assertEquals(refused.structuredContent?.["code"], "not_allowed");
  assertEquals(ran.map((each) => each.command), ["vault.board.writer.undo.plan"]);
  await gateway.closeAll();
});

Deno.test("author undo over MCP: an agent with no board in scope is refused", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [] });
  const refused = await call(gateway, session, "vault_board_writer_undo", {
    board: BOARD,
    ...WHO,
    since: 0,
  });
  assertEquals(refused.structuredContent?.["code"], "not_allowed");
  assertEquals(ran, []);
  await gateway.closeAll();
});

Deno.test("author undo over MCP: hostile boards, kinds, names and times are refused before the host", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: "all" });
  const good = { board: BOARD, ...WHO, since: 0 };
  const hostile: unknown[] = [
    { ...good, board: "<script>alert(1)</script>" },
    { ...good, board: BOARD.toLowerCase() },
    { ...good, board: `${BOARD}0` },
    { ...good, kind: "robot" },
    { ...good, kind: "__proto__" },
    { ...good, name: "" },
    { ...good, name: "x".repeat(81) },
    { ...good, since: -1 },
    { ...good, since: Number.NaN },
    { ...good, since: "0" },
    { ...good, since: Number.MAX_SAFE_INTEGER },
    { board: BOARD, ...WHO },
    ...PROTOTYPE_WORDS.map((word) => ({ ...good, board: word })),
  ];
  for (const args of hostile) {
    const result = await call(gateway, session, "vault_board_writer_undo", args);
    assert(result.isError === true || ran.length === 0, JSON.stringify(args));
  }
  assertEquals(ran, []);
  await gateway.closeAll();
});
