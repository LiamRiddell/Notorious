/**
 * @module
 * The built-in agent's session over a gateway (#1441, ADR-0337): its name is the model's with the
 * mark, within the length every writer's name fits and never splitting a character; it lists the
 * tools an MCP client of its scope would; a tool's refusal comes back in the gateway's words; and
 * a gateway with no room left refuses the run by name rather than leaving it waiting.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import {
  BUILT_IN_MARK,
  MAX_AGENT_SESSIONS,
  MCP_VERSIONS,
  McpGateway,
} from "@notorious/mcp-gateway";
import { MAX_NAME } from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import { builtInName, BuiltInSession } from "../src/builtInAgent.ts";

/**
 * A gateway with no boards, as the built-in agent's would be with an empty vault.
 */
function gateway(): McpGateway {
  return new McpGateway({
    boards: { list: () => [] },
    connect: () => Promise.reject(new Error("no boards here")),
    builtIn: true,
  });
}

Deno.test("built-in session: the name is the model's with the mark, within the writer's name length", () => {
  assertEquals(builtInName("gpt-5"), `gpt-5 ${BUILT_IN_MARK}`);
  const long = builtInName("m".repeat(500));
  assert(long.endsWith(` ${BUILT_IN_MARK}`));
  assert(long.length <= MAX_NAME, String(long.length));
  // A character outside the basic plane is kept whole or left out, never split.
  const emoji = builtInName("\u{1F642}".repeat(100));
  assert(emoji.length <= MAX_NAME);
  assert(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(emoji), emoji);
  // Hidden characters go, and a name with nothing left reads as the plain word.
  assertEquals(builtInName("gp‮t"), `gpt ${BUILT_IN_MARK}`);
  for (const edge of TEXT_EDGES) assert(builtInName(edge).endsWith(BUILT_IN_MARK), edge);
});

Deno.test("built-in session: it lists the tools of its scope and is refused a board outside it", async () => {
  const session = await BuiltInSession.open(gateway(), builtInName("gpt"), {
    readOnly: false,
    boards: ["B".repeat(26)],
  });
  try {
    assertEquals(session.name, `gpt ${BUILT_IN_MARK}`);
    assertEquals(session.board, "B".repeat(26));
    const tools = (await session.tools()).map((tool) => tool.name);
    assert(tools.includes("board_block_add"));
    assert(tools.includes("board_batch"));
    // App commands are never tools, and a board-scoped agent has no vault tree tools.
    assert(!tools.some((name) => name.startsWith("app_")));
    assert(!tools.includes("vault_board_create"));
    const refused = await session.call("board_block_move", {
      board: "Z".repeat(26),
      id: "s1",
      x: 0,
      y: 0,
    });
    assertEquals(
      refused.refusal,
      "The agent was refused board_block_move: you may not use board ZZZZZZZZZZZZZZZZZZZZZZZZZZ.",
    );
    const unknown = await session.call("no_such_tool", {});
    assert(unknown.refusal?.includes("unknown tool"), unknown.refusal ?? "");
  } finally {
    await session.close();
  }
});

Deno.test("built-in session: a read-only scope offers no edits", async () => {
  const session = await BuiltInSession.open(gateway(), builtInName("gpt"), {
    readOnly: true,
    boards: [],
  });
  const tools = (await session.tools()).map((tool) => tool.name);
  assert(!tools.includes("board_block_add"));
  assert(tools.includes("board_block_read"));
  assertEquals(session.board, null);
  await session.close();
});

Deno.test("built-in session: a gateway with no room refuses the run by name", async () => {
  const full = gateway();
  for (let index = 0; index < MAX_AGENT_SESSIONS; index++) {
    full.initialize({ scope: { readOnly: true, boards: [] } }, {
      id: index,
      method: "initialize",
      params: { protocolVersion: MCP_VERSIONS[0] },
    });
  }
  await assertRejects(
    () => BuiltInSession.open(full, "gpt", { readOnly: true, boards: [] }),
    InvalidOperationError,
    "too many agents",
  );
  await full.closeAll();
});
