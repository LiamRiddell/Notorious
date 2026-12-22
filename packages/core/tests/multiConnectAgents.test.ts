/**
 * @module
 * Joining many blocks to one through the tool agents call (#525), with the gateway in front of
 * a collaboration server: `board_connector_add_many` draws one connector for each block, a read
 * only agent may not, and a board outside the agent's scope is refused, changing nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessConnect } from "../src/agents.ts";
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000MCN";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one empty board, a gateway in front of it, and a maker of agent sessions, read
 * only or not.
 */
function setUp() {
  // The connectors plugin's commands, as the app's board worker and gateway hold them (ADR-0393).
  const server = new CollaborationServer({ registry: CONNECTORS_REGISTRY });
  server.openBoard(BOARD, Board.create());
  const gateway = new McpGateway({
    registry: CONNECTORS_REGISTRY,
    boards: { list: () => [{ id: BOARD, name: "Joins" }] },
    connect: inProcessConnect(server),
  });
  const session = (name: string, readOnly = false) => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name } } };
    const made = gateway.initialize({ scope: { readOnly, boards: "all" } }, start).session;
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
 * The calls that add a note for each id, side by side, and a connector for each pair.
 */
async function draw(
  gateway: McpGateway,
  session: AgentSession,
  notes: readonly string[],
  links: readonly (readonly [string, string])[],
): Promise<void> {
  for (const [index, id] of notes.entries()) {
    const block = { id, kind: "note", x: index * 400, y: 0, w: 300, h: 200, title: `Step ${id}` };
    const added = await call(gateway, session, "board_block_add", { board: BOARD, block });
    assertEquals(added.refused, false, JSON.stringify(added.content));
  }
  for (const [index, [from, to]] of links.entries()) {
    const id = `line${index}`;
    const added = await call(gateway, session, "board_connector_add", {
      board: BOARD,
      id,
      from,
      to,
    });
    assertEquals(added.refused, false, JSON.stringify(added.content));
  }
}

/**
 * A list read from a tool answer, sorted; empty when it is no list.
 */
function sorted(value: unknown): unknown[] {
  return Array.isArray(value) ? [...value].sort() : [];
}

Deno.test("multi connect agents: an agent joins blocks, a read-only agent and an unscoped board are refused", async () => {
  const { server, gateway, session } = setUp();
  try {
    // An agent draws four blocks, then joins three of them to the fourth in one call.
    const agent = session("Planner");
    await draw(gateway, agent, ["a", "b", "c", "t"], []);
    const joined = await call(gateway, agent, "board_connector_add_many", {
      board: BOARD,
      from: ["a", "b", "c"],
      to: "t",
      refuse: ["self", "repeat", "loop"],
    });
    assertEquals(joined.refused, false, JSON.stringify(joined.content));
    const flow = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "t" });
    assertEquals(sorted(flow.content["incomers"]), ["a", "b", "c"]);
    // A repeat is refused whole by name, and nothing changes.
    const again = await call(gateway, agent, "board_connector_add_many", {
      board: BOARD,
      from: ["a"],
      to: "t",
      refuse: ["repeat"],
    });
    assertEquals([again.refused, again.content["code"]], [true, "invalid"]);
    // A read-only agent and a board that is not there are refused alike.
    const reader = session("Reader", true);
    const blocked = await call(gateway, reader, "board_connector_add_many", {
      board: BOARD,
      from: ["a"],
      to: "b",
    });
    assertEquals(blocked.refused, true);
    const elsewhere = await call(gateway, agent, "board_connector_add_many", {
      board: "01JB8Q00000000000000000XXX",
      from: ["a"],
      to: "b",
    });
    assertEquals(elsewhere.refused, true);
    const after = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "t" });
    assertEquals(sorted(after.content["incomers"]), ["a", "b", "c"]);
  } finally {
    server.close();
  }
});
