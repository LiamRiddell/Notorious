/**
 * @module
 * Checking a connection before it is drawn, through the tools agents call (#538), with the
 * gateway in front of a collaboration server as the core runs them: `board_connector_check`
 * answers each rule a connection breaks; `board_connector_add` and `board_connector_reconnect`
 * with `refuse` are refused as invalid naming the rule and change nothing, and draw as before
 * when the rules hold; a read-only agent checks but may not draw. Hostile: unknown rule names and
 * blocks named like inherited properties.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessConnect } from "../src/agents.ts";
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000CNK";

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
    boards: { list: () => [{ id: BOARD, name: "Checks" }] },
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
 * The outgoers of block `block`, read through the flow tool.
 */
async function outgoers(gateway: McpGateway, session: AgentSession, block: string) {
  const read = await call(gateway, session, "board_flow_read", { board: BOARD, block });
  return read.content["outgoers"];
}

Deno.test("connection agents: an agent checks a connection and is told each rule it breaks", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    // a feeds b and b feeds c, so c to a closes a loop and a to c breaks nothing.
    await draw(gateway, agent, ["a", "b", "c"], [["a", "b"], ["b", "c"]]);
    const loop = await call(gateway, agent, "board_connector_check", {
      board: BOARD,
      from: "c",
      to: "a",
    });
    assertEquals(loop.refused, false);
    const { seq, ...answer } = loop.content;
    assertEquals(typeof seq, "number");
    assertEquals(answer, {
      from: "c",
      to: "a",
      allowed: false,
      broken: [{
        rule: "loop",
        message: "a connector from c to a would close a loop: a flow already runs from a to c",
      }],
    });
    const fine = await call(gateway, agent, "board_connector_check", {
      board: BOARD,
      from: "a",
      to: "c",
      rules: ["self", "repeat", "loop"],
    });
    assertEquals([fine.content["allowed"], fine.content["broken"]], [true, []]);
    const missing = await call(gateway, agent, "board_connector_check", {
      board: BOARD,
      from: "a",
      to: "zz",
    });
    assertEquals([missing.refused, missing.content["code"]], [true, "missing"]);
  } finally {
    server.close();
  }
});

Deno.test("connection agents: refuse holds adding and reconnecting, changing nothing", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await draw(gateway, agent, ["a", "b", "c"], [["a", "b"], ["b", "c"]]);
    const added = await call(gateway, agent, "board_connector_add", {
      board: BOARD,
      id: "back",
      from: "c",
      to: "a",
      refuse: ["loop"],
    });
    assertEquals([added.refused, added.content["code"]], [true, "invalid"]);
    assertEquals(await outgoers(gateway, agent, "c"), []);
    const moved = await call(gateway, agent, "board_connector_reconnect", {
      board: BOARD,
      id: "line1",
      end: "to",
      block: "a",
      refuse: ["loop"],
    });
    assertEquals([moved.refused, moved.content["code"]], [true, "invalid"]);
    assertEquals(await outgoers(gateway, agent, "b"), ["c"]);
    // The rules hold for a to c, so it is drawn as ever.
    const kept = await call(gateway, agent, "board_connector_add", {
      board: BOARD,
      id: "skip",
      from: "a",
      to: "c",
      refuse: ["self", "repeat", "loop"],
    });
    assertEquals(kept.refused, false);
    assertEquals(await outgoers(gateway, agent, "a"), ["b", "c"]);
  } finally {
    server.close();
  }
});

Deno.test("connection agents: a read-only agent checks connections and may not draw them", async () => {
  const { server, gateway, session } = setUp();
  try {
    await draw(gateway, session("Planner"), ["a", "b"], [["a", "b"]]);
    const reader = session("Reader", true);
    const checked = await call(gateway, reader, "board_connector_check", {
      board: BOARD,
      from: "a",
      to: "b",
    });
    assertEquals([checked.refused, checked.content["allowed"]], [false, false]);
  } finally {
    server.close();
  }
});

Deno.test("connection agents: hostile: unknown rules and blocks named like inherited properties", async () => {
  const { server, gateway, session } = setUp();
  try {
    const agent = session("Planner");
    await draw(gateway, agent, ["a"], []);
    for (const rules of [["cycle"], ["loop", "loop"], ["__proto__"], "loop", [], null]) {
      const result = await call(gateway, agent, "board_connector_check", {
        board: BOARD,
        from: "a",
        to: "a",
        rules,
      });
      // An empty list is allowed and asks for no rule; the rest are refused by name.
      if (Array.isArray(rules) && rules.length === 0) assertEquals(result.content["allowed"], true);
      else assert(result.refused, JSON.stringify(rules));
    }
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    await expectPrototypeUntouched(async () => {
      const links = words.slice(1).map((word, index): [string, string] => [
        words[index] ?? "",
        word,
      ]);
      await draw(gateway, agent, words, links);
      const last = words.at(-1) ?? "";
      const back = await call(gateway, agent, "board_connector_check", {
        board: BOARD,
        from: last,
        to: "__proto__",
      });
      assertEquals(back.content["allowed"], false);
    });
  } finally {
    server.close();
  }
});
