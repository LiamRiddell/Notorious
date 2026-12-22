/**
 * Restoring a board to a point of its history through MCP (#454, ADR-0244): an agent whose scope
 * reaches one board is offered `vault_board_restore` and `vault_board_restore_plan` for that
 * board alone, an agent that may only read can plan but not restore, and a board outside the
 * scope, or a name that is no board, never reaches the host.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope } from "../module.ts";
import { historyRegistry } from "./historyStandIns.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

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

Deno.test("board restore over MCP: an agent scoped to one board restores that board and no other", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] });
  const names = await toolNames(gateway, session);
  assert(names.includes("vault_board_restore") && names.includes("vault_board_restore_plan"));
  // Vault commands that change the tree are still not offered to it.
  assert(!names.includes("vault_board_create"));
  const done = await call(gateway, session, "vault_board_restore", { board: BOARD, index: 3 });
  assertEquals(done.isError, undefined);
  assertEquals(ran.map((each) => each.command), ["vault.board.restore"]);
  const outside = await call(gateway, session, "vault_board_restore", { board: OTHER, index: 3 });
  assertEquals(outside.isError, true);
  assertEquals(outside.structuredContent?.["code"], "not_allowed");
  const planOutside = await call(gateway, session, "vault_board_restore_plan", {
    board: OTHER,
    index: 3,
  });
  assertEquals(planOutside.structuredContent?.["code"], "not_allowed");
  assertEquals(ran.length, 1, "the host was never asked about a board outside the scope");
  await gateway.closeAll();
});

Deno.test("board restore over MCP: an agent that may only read can plan, and cannot restore", async () => {
  const { gateway, session, ran } = setUp({ readOnly: true, boards: [BOARD] });
  const planned = await call(gateway, session, "vault_board_restore_plan", {
    board: BOARD,
    time: 1_700_000_000_000,
  });
  assertEquals(planned.isError, undefined);
  const refused = await call(gateway, session, "vault_board_restore", { board: BOARD, index: 0 });
  assertEquals(refused.isError, true);
  assertEquals(refused.structuredContent?.["code"], "not_allowed");
  assertEquals(ran.map((each) => each.command), ["vault.board.restore.plan"]);
  await gateway.closeAll();
});

Deno.test("board restore over MCP: an agent with no board in scope is refused", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [] });
  const refused = await call(gateway, session, "vault_board_restore", { board: BOARD, index: 0 });
  assertEquals(refused.structuredContent?.["code"], "not_allowed");
  assertEquals(ran, []);
  await gateway.closeAll();
});

Deno.test("board restore over MCP: hostile boards and points are refused before the host", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: "all" });
  const hostile: unknown[] = [
    { board: "<script>alert(1)</script>", index: 0 },
    { board: BOARD.toLowerCase(), index: 0 },
    { board: `${BOARD}0`, index: 0 },
    { board: BOARD, index: 1.5 },
    { board: BOARD, index: -2 },
    { board: BOARD, index: "0" },
    { board: BOARD, time: -1 },
    { board: BOARD, time: Number.NaN },
    ...PROTOTYPE_WORDS.map((word) => ({ board: word, index: 0 })),
  ];
  for (const args of hostile) {
    const result = await call(gateway, session, "vault_board_restore", args);
    assert(result.isError === true || ran.length === 0, JSON.stringify(args));
  }
  assertEquals(ran, []);
  await gateway.closeAll();
});
