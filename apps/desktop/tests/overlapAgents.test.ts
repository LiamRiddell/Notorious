/**
 * @module
 * Overlapping blocks through the tools agents call (#505, #554), with the gateway in front of a
 * collaboration server as the core runs them: `board_block_overlaps` names the pairs that
 * overlap, `board_block_separate` moves them apart as one change that one undo puts back, and the
 * next read finds none; a read-only agent finds overlaps but may not move them; refusals come by
 * name for a missing block and lists out of bounds. Hostile: blocks named like inherited
 * properties. Both tools are the arranging plugin's (`@notorious/plugin-arranging`), handed to the
 * server and the gateway as the app's composition hands them (ADR-0364).
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { createRegistry } from "@notorious/commands";
import { inProcessConnect } from "@notorious/core";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000VRP";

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
  const registry = createRegistry(CORE_PLUGIN_PACKAGES);
  const server = new CollaborationServer({ registry });
  server.openBoard(BOARD, Board.create());
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Overlaps" }] },
    connect: inProcessConnect(server),
    registry,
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
 * The pairs a read of the board finds overlapping.
 */
async function pairsOf(gateway: McpGateway, session: AgentSession, ids?: readonly string[]) {
  const args = ids === undefined ? { board: BOARD } : { board: BOARD, ids };
  return (await call(gateway, session, "board_block_overlaps", args)).content["pairs"];
}

/**
 * Adds notes 300 by 200 at the given x, each named by its id, all at y 0.
 */
async function notesAt(
  gateway: McpGateway,
  session: AgentSession,
  places: readonly (readonly [string, number])[],
): Promise<void> {
  for (const [id, x] of places) {
    const block = { id, kind: "note", x, y: 0, w: 300, h: 200, title: id };
    const added = await call(gateway, session, "board_block_add", { board: BOARD, block });
    assertEquals(added.refused, false, JSON.stringify(added.content));
  }
}

Deno.test("overlap agents: find overlaps, move them apart in one change, and undo it", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    // a and b overlap by 100; c is far from both.
    await notesAt(gateway, agent, [["a", 0], ["b", 200], ["c", 3000]]);
    assertEquals(await pairsOf(gateway, agent), [["a", "b"]]);
    assertEquals(await pairsOf(gateway, agent, ["c"]), []);
    const moved = await call(gateway, agent, "board_block_separate", {
      board: BOARD,
      ids: ["a", "b", "c"],
    });
    assertEquals(moved.refused, false, JSON.stringify(moved.content));
    assertEquals(await pairsOf(gateway, agent), []);
    const undone = await call(gateway, agent, "board_history_undo", { board: BOARD });
    assertEquals(undone.refused, false);
    assertEquals(await pairsOf(gateway, agent), [["a", "b"]]);
  } finally {
    server.close();
  }
});

Deno.test("overlap agents: a read-only agent finds overlaps and may not move them", async () => {
  const { server, gateway, session } = setUp();
  try {
    await notesAt(gateway, session("Planner"), [["a", 0], ["b", 200]]);
    const reader = session("Reader", true);
    assertEquals(await pairsOf(gateway, reader), [["a", "b"]]);
    const moved = await call(gateway, reader, "board_block_separate", {
      board: BOARD,
      ids: ["a", "b"],
    });
    assert(moved.refused);
  } finally {
    server.close();
  }
});

Deno.test("overlap agents: refusals by name for a missing block and lists out of bounds", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await notesAt(gateway, agent, [["a", 0], ["b", 200]]);
    const missing = await call(gateway, agent, "board_block_overlaps", {
      board: BOARD,
      ids: ["zz"],
    });
    assertEquals([missing.refused, missing.content["code"]], [true, "missing"]);
    for (const ids of [[], ["a", "a"], "a", ["<script>"]]) {
      const result = await call(gateway, agent, "board_block_overlaps", { board: BOARD, ids });
      assert(result.refused, JSON.stringify(ids));
    }
    const one = await call(gateway, agent, "board_block_separate", { board: BOARD, ids: ["a"] });
    assert(one.refused);
    const gone = await call(gateway, agent, "board_block_separate", {
      board: BOARD,
      ids: ["a", "zz"],
    });
    assertEquals([gone.refused, gone.content["code"]], [true, "missing"]);
  } finally {
    server.close();
  }
});

Deno.test("overlap agents: hostile: blocks named like inherited properties", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    await expectPrototypeUntouched(async () => {
      // Every word's note on one point, then moved apart.
      await notesAt(gateway, agent, words.map((word) => [word, 0] as const));
      const before = await pairsOf(gateway, agent);
      assertEquals(
        Array.isArray(before) ? before.length : 0,
        (words.length * (words.length - 1)) / 2,
      );
      const moved = await call(gateway, agent, "board_block_separate", {
        board: BOARD,
        ids: words,
      });
      assertEquals(moved.refused, false, JSON.stringify(moved.content));
      assertEquals(await pairsOf(gateway, agent), []);
    });
  } finally {
    server.close();
  }
});
