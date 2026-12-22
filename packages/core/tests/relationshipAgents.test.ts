/**
 * @module
 * Relationship reads through the tools agents call (#1274, ADR-0320), with the gateway in front
 * of a collaboration server as the core runs them: `board_graph_read` answers Mermaid text an
 * agent reads first, with the ids map, folds and version beside it; `board_block_read` carries a
 * `relationships` section of the blocks read and their neighbors; `since` answers only what
 * changed after adds, removals and relabels. Refusals come by name: a focus block the board does
 * not hold is `missing`, a board outside the agent's scope `not_allowed`, and a focus list past
 * its limit, a budget out of range or a detail that is none are refused before the board is read.
 */
import "#sticky-core";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessConnect } from "../src/agents.ts";
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000FWX";
const ELSEWHERE = "01JB8Q00000000000000000FWY";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with two empty boards, a gateway in front of it, and a maker of agent sessions that
 * may use the boards named.
 */
function setUp() {
  // The connectors plugin's reads, as the app's board worker and gateway hold them (ADR-0394).
  const server = new CollaborationServer({ registry: CONNECTORS_REGISTRY });
  server.openBoard(BOARD, Board.create());
  server.openBoard(ELSEWHERE, Board.create());
  const gateway = new McpGateway({
    registry: CONNECTORS_REGISTRY,
    boards: { list: () => [{ id: BOARD, name: "Plans" }, { id: ELSEWHERE, name: "Other" }] },
    connect: inProcessConnect(server),
  });
  const session = (name: string, boards: readonly string[] | "all" = "all") => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name } } };
    const made = gateway.initialize({ scope: { readOnly: false, boards } }, start).session;
    assert(made instanceof AgentSession);
    gateway.attach(made, () => {});
    return made;
  };
  return { gateway, session };
}

/**
 * Each call's request id, used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool and answers its text, its structured content, and whether it was refused.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: Record<string, unknown>,
): Promise<{ refused: boolean; text: string; content: Record<string, unknown> }> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  const parts = isRecord(result) && Array.isArray(result["content"]) ? result["content"] : [];
  const first: unknown = parts[0];
  const text = isRecord(first) && typeof first["text"] === "string" ? first["text"] : "";
  return {
    refused: isRecord(result) && result["isError"] === true,
    text,
    content: isRecord(content) ? content : {},
  };
}

/**
 * Draws stickies with titles `Step <id>` side by side and a connector for each pair.
 */
async function draw(
  gateway: McpGateway,
  session: AgentSession,
  notes: readonly string[],
  links: readonly (readonly [string, string])[],
): Promise<void> {
  for (const [index, id] of notes.entries()) {
    const block = { id, kind: "sticky", x: index * 400, y: 0, w: 300, h: 200, text: `Step ${id}` };
    const added = await call(gateway, session, "board_block_add", { board: BOARD, block });
    assertEquals(added.refused, false, JSON.stringify(added.content));
  }
  for (const [from, to] of links) {
    const id = `${from}to${to}`;
    const added = await call(gateway, session, "board_connector_add", {
      board: BOARD,
      id,
      from,
      to,
    });
    assertEquals(added.refused, false, JSON.stringify(added.content));
  }
}

Deno.test("relationship agents: board_graph_read answers Mermaid text with its ids beside", async () => {
  const { gateway, session } = setUp();
  const agent = session("Planner");
  await draw(gateway, agent, ["a", "b", "c", "d"], [["a", "b"], ["b", "c"], ["c", "d"]]);
  const read = await call(gateway, agent, "board_graph_read", {
    board: BOARD,
    focus: ["b"],
    depth: 1,
  });
  assertEquals(read.refused, false, read.text);
  // The text an agent reads first is the Mermaid text itself, then the map.
  assert(read.text.startsWith("flowchart LR\n%% board "), read.text.slice(0, 80));
  assertStringIncludes(read.text, '["Step b"]');
  assertStringIncludes(read.text, '["Step a"]');
  assert(!read.text.includes('["Step d"]'));
  const ids = read.content["ids"];
  assert(isRecord(ids));
  // By default only the focus block and the connectors between focus blocks have ids.
  assertEquals(Object.values(ids), ["b"]);
  assertEquals(typeof read.content["version"], "number");
  assertEquals(read.content["omitted"], 0);
});

Deno.test("relationship agents: board_block_read carries the blocks' relationships", async () => {
  const { gateway, session } = setUp();
  const agent = session("Reader");
  await draw(gateway, agent, ["a", "b", "c"], [["a", "b"], ["b", "c"]]);
  const read = await call(gateway, agent, "board_block_read", { board: BOARD, ids: ["a"] });
  assertEquals(read.refused, false);
  const relationships = read.content["relationships"];
  assert(isRecord(relationships));
  assert(typeof relationships["text"] === "string");
  assertStringIncludes(relationships["text"], '["Step b"]');
  assert(!relationships["text"].includes('["Step c"]'));
  const ids = relationships["ids"];
  assert(isRecord(ids));
  assertEquals(Object.values(ids).sort(), ["a", "atob", "b"]);
});

Deno.test("relationship agents: since answers what was added, removed and relabeled", async () => {
  const { gateway, session } = setUp();
  const agent = session("Watcher");
  await draw(gateway, agent, ["a", "b"], [["a", "b"]]);
  const first = await call(gateway, agent, "board_graph_read", { board: BOARD, ids: "all" });
  const version = first.content["version"];
  assert(typeof version === "number");
  await draw(gateway, agent, ["c"], [["b", "c"]]);
  const relabel = { board: BOARD, id: "a", title: "Step a, again" };
  assertEquals((await call(gateway, agent, "board_block_rename", relabel)).refused, false);
  const removal = { board: BOARD, id: "atob" };
  assertEquals((await call(gateway, agent, "board_connector_remove", removal)).refused, false);
  const delta = await call(gateway, agent, "board_graph_read", { board: BOARD, since: version });
  assertEquals(delta.refused, false, delta.text);
  assertStringIncludes(delta.text, `since ${version}`);
  assertStringIncludes(delta.text, '["Step c"]');
  assertStringIncludes(delta.text, '["Step a, again"]');
  assert(!delta.text.includes('["Step b"]'));
  const ids = first.content["ids"];
  assert(isRecord(ids));
  const gone = Object.entries(ids).find(([, id]) => id === "atob")?.[0];
  assertStringIncludes(delta.text, `%% removed ${gone}`);
});

Deno.test("relationship agents: refusals by name, before the board is read where they can be", async () => {
  const { gateway, session } = setUp();
  const agent = session("Careful");
  await draw(gateway, agent, ["a"], []);
  const missing = await call(gateway, agent, "board_graph_read", { board: BOARD, focus: ["zz"] });
  assertEquals(missing.refused, true);
  assertEquals(missing.content["code"], "missing");
  const tooMany = Array.from({ length: 1_001 }, (_, index) => `b${index}`);
  for (
    const bad of [
      { focus: tooMany },
      { focus: ["a", "a"] },
      { budget: 99 },
      { budget: 100_001 },
      { detail: "everything" },
      { ids: "some" },
      { direction: "sideways" },
      { depth: -1 },
      { since: 1.5 },
      { focus: ["../../etc"] },
    ]
  ) {
    const refused = await call(gateway, agent, "board_graph_read", { board: BOARD, ...bad });
    assertEquals(refused.refused, true, JSON.stringify(bad).slice(0, 80));
    assertEquals(refused.content["code"], "invalid", JSON.stringify(bad).slice(0, 80));
  }
  // An agent kept to another board may not read this one's relationships.
  const elsewhere = session("Elsewhere", [ELSEWHERE]);
  const outside = await call(gateway, elsewhere, "board_graph_read", { board: BOARD });
  assertEquals(outside.content["code"], "not_allowed");
});

Deno.test("hostile: focus ids named like inherited properties are blocks like any other", async () => {
  await expectPrototypeUntouched(async () => {
    const { gateway, session } = setUp();
    const agent = session("Words");
    await draw(gateway, agent, PROTOTYPE_WORDS, [["__proto__", "constructor"]]);
    const read = await call(gateway, agent, "board_graph_read", {
      board: BOARD,
      focus: ["__proto__"],
      ids: "all",
    });
    assertEquals(read.refused, false, read.text);
    const ids = read.content["ids"];
    assert(isRecord(ids));
    assertEquals(Object.values(ids).sort(), ["__proto__", "__proto__toconstructor", "constructor"]);
  });
});
