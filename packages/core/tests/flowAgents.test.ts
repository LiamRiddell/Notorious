/**
 * @module
 * Reading flows through the tool agents call (#530), with the gateway in front of a collaboration
 * server as the core runs them: what feeds a block, what it feeds, and every block a flow reaches,
 * named by kind and title; a connector with a free end joins nothing; an undone connector is gone
 * from the next read; a read-only agent reads flows too. Refusals come by name: a block the board
 * does not hold is `missing`, and a direction or depth out of bounds is refused before the board
 * is read. Blocks named like inherited properties are ordinary blocks.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessConnect } from "../src/agents.ts";
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000FWX";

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
  // The connectors plugin's reads, as the app's board worker and gateway hold them (ADR-0394).
  const server = new CollaborationServer({ registry: CONNECTORS_REGISTRY });
  server.openBoard(BOARD, Board.create());
  const gateway = new McpGateway({
    registry: CONNECTORS_REGISTRY,
    boards: { list: () => [{ id: BOARD, name: "Flows" }] },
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

Deno.test("flow agents: an agent reads what feeds a block and what it feeds", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await draw(gateway, agent, ["a", "b", "c", "d"], [["a", "b"], ["b", "c"], ["c", "d"]]);
    // A line from b to a point on the board joins nothing.
    const free = { board: BOARD, id: "loose", from: "b", to: { x: 5000, y: 5000 } };
    assertEquals((await call(gateway, agent, "board_connector_add", free)).refused, false);
    const near = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "b" });
    assertEquals(near.refused, false);
    // The answer also names the board's sequence number it was read at.
    const { seq, ...flows } = near.content;
    assertEquals(typeof seq, "number");
    assertEquals(flows, {
      block: "b",
      direction: "both",
      depth: 1,
      incomers: ["a"],
      outgoers: ["c"],
      reached: [
        { id: "c", depth: 1, kind: "note", title: "Step c" },
        { id: "a", depth: 1, kind: "note", title: "Step a" },
      ],
      connectors: ["line0", "line1"],
      // Nothing is folded; folding b would put away c and d, which only b leads to.
      folded: false,
      foldsAway: ["c", "d"],
      hidden: [],
    });
    const downstream = await call(gateway, agent, "board_flow_read", {
      board: BOARD,
      block: "a",
      direction: "out",
      depth: 100,
    });
    assertEquals(
      Array.isArray(downstream.content["reached"]) ? downstream.content["reached"].length : 0,
      3,
    );
    assertEquals(downstream.content["connectors"], ["line0", "line1", "line2"]);
    // The agent folds b (#550): read from a, b stays and c and d are put away.
    const fold = { board: BOARD, ids: ["b"], folded: true };
    assertEquals((await call(gateway, agent, "board_block_fold", fold)).refused, false);
    const folded = await call(gateway, agent, "board_flow_read", {
      board: BOARD,
      block: "a",
      direction: "out",
      depth: 100,
    });
    assertEquals(folded.content["hidden"], ["c", "d"]);
    // Folding d, which leads nowhere, is refused by name.
    const nowhere = await call(gateway, agent, "board_block_fold", { ...fold, ids: ["d"] });
    assertEquals(nowhere.refused, true);
  } finally {
    server.close();
  }
});

Deno.test("flow agents: an undone connector is gone from the next read", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await draw(gateway, agent, ["a", "b"], [["a", "b"]]);
    const before = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "a" });
    assertEquals(before.content["outgoers"], ["b"]);
    assertEquals(
      (await call(gateway, agent, "board_history_undo", { board: BOARD })).refused,
      false,
    );
    const after = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "a" });
    assertEquals([after.content["outgoers"], after.content["connectors"]], [[], []]);
  } finally {
    server.close();
  }
});

Deno.test("flow agents: a read-only agent reads flows and may not draw them", async () => {
  const { server, gateway, session } = setUp();
  try {
    await draw(gateway, session("Planner"), ["a", "b"], [["a", "b"]]);
    const reader = session("Reader", true);
    const read = await call(gateway, reader, "board_flow_read", { board: BOARD, block: "b" });
    assertEquals([read.refused, read.content["incomers"]], [false, ["a"]]);
    const drawn = await call(gateway, reader, "board_connector_add", {
      board: BOARD,
      id: "mine",
      from: "b",
      to: "a",
    });
    assert(drawn.refused);
  } finally {
    server.close();
  }
});

Deno.test("flow agents: refusals: a missing block, a direction or depth out of bounds", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await draw(gateway, agent, ["a"], []);
    const missing = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "zz" });
    assertEquals([missing.refused, missing.content["code"]], [true, "missing"]);
    for (
      const wrong of [
        { direction: "sideways" },
        { direction: "IN" },
        { depth: 0 },
        { depth: -1 },
        { depth: 1.5 },
        { depth: 100_001 },
        { depth: "2" },
        { block: "a b" },
        { block: "" },
        { block: "<script>" },
        { extra: true },
      ]
    ) {
      const result = await call(gateway, agent, "board_flow_read", {
        board: BOARD,
        block: "a",
        ...wrong,
      });
      assert(result.refused, JSON.stringify(wrong));
    }
    // A block with no connectors reads as alone.
    const alone = await call(gateway, agent, "board_flow_read", { board: BOARD, block: "a" });
    assertEquals([alone.content["incomers"], alone.content["reached"]], [[], []]);
  } finally {
    server.close();
  }
});

Deno.test("flow agents: hostile: blocks named like inherited properties", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    await expectPrototypeUntouched(async () => {
      const links = words.slice(1).map((word, index): [string, string] => [
        words[index] ?? "",
        word,
      ]);
      await draw(gateway, agent, words, links);
      const read = await call(gateway, agent, "board_flow_read", {
        board: BOARD,
        block: "__proto__",
        direction: "out",
        depth: 100,
      });
      assertEquals(read.refused, false);
      const reached = read.content["reached"];
      assertEquals(Array.isArray(reached) ? reached.length : 0, words.length - 1);
    });
  } finally {
    server.close();
  }
});
