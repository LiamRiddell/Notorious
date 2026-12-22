/**
 * @module
 * An agent reads the gateway's own words when it is refused (#797): a subscribe whose board
 * cannot be reached says the board is not available, as a read or a tool does, instead of the
 * failure's own text (a script error with where it was thrown, or the core's message naming the
 * vault's folder), and a tool name that is not text is refused as such, never shown as
 * `[object Object]` (`unknownTool`). Boundary: the board's own refusal still reaches the agent,
 * a name at the 64 character limit. Hostile: prototype words, markup and objects as tool names.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Transport } from "@notorious/protocol";
import { AgentSession, boardUri, McpGateway, unknownTool } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

Deno.test("unknown tool: a text name is shown, cut at 64 characters", () => {
  assertEquals(unknownTool("board_fly"), "unknown tool board_fly");
  assertEquals(unknownTool("x".repeat(64)), `unknown tool ${"x".repeat(64)}`);
  assertEquals(unknownTool("x".repeat(65)), `unknown tool ${"x".repeat(64)}`);
  assertEquals(unknownTool(""), "unknown tool ");
});

Deno.test("unknown tool: hostile: a name that is not text is refused as such", () => {
  for (const name of [{ a: 1 }, ["board_list"], 7, null, undefined, true, Symbol("x")]) {
    const message = unknownTool(name);
    assertEquals(message, "a tool name is text");
    assert(!message.includes("[object"));
  }
});

/**
 * A gateway whose board connections fail with `failure`, and an agent's session on it.
 */
function setUp(failure: () => never) {
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: (): Transport => failure(),
  });
  const start = { id: 0, method: "initialize", params: {} };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const ask = (id: number, method: string, params: Record<string, unknown>) =>
    gateway.handle(session, { kind: "request", request: { id, method, params } });
  return { gateway, ask };
}

Deno.test("honest refusals: a subscribe that cannot reach its board names nothing of the host", async () => {
  const failures: (() => never)[] = [
    () => {
      throw new Error("Trip is no longer at C:\\Users\\sam\\Documents\\Notorious\\Trip");
    },
    () => {
      throw new TypeError("Cannot read properties of undefined (reading 'path') at core.ts:2219");
    },
    () => {
      throw new RangeError("Maximum call stack size exceeded");
    },
  ];
  for (const failure of failures) {
    const { gateway, ask } = setUp(failure);
    const answer = JSON.stringify(await ask(1, "resources/subscribe", { uri: boardUri(BOARD) }));
    assertStringIncludes(answer, `board ${BOARD} is not available to you`);
    for (const leak of ["Users", "core.ts", "Cannot read", "call stack"]) {
      assert(!answer.includes(leak), `${leak} in ${answer}`);
    }
    await gateway.closeAll();
  }
});

Deno.test("honest refusals: boundary: the session's own refusal still reaches the agent", async () => {
  const { gateway, ask } = setUp(() => {
    throw new Error("unreachable");
  });
  await gateway.closeAll();
  // The session ended, so its connection is refused by name, not as a board gone.
  const answer = JSON.stringify(await ask(1, "resources/subscribe", { uri: boardUri(BOARD) }));
  assertStringIncludes(answer, "the session has ended");
});

Deno.test("honest refusals: hostile: odd tool names are refused in the gateway's words", async () => {
  const { gateway, ask } = setUp(() => {
    throw new Error("unreachable");
  });
  await expectPrototypeUntouched(async () => {
    const names: unknown[] = [{ a: 1 }, [1, 2], ...PROTOTYPE_WORDS, "<script>alert(1)</script>"];
    for (const [index, name] of names.entries()) {
      const answer = JSON.stringify(await ask(index + 1, "tools/call", { name, arguments: {} }));
      assert(!answer.includes("[object"), answer);
      assert(/unknown tool|a tool name is text/.test(answer), answer);
    }
  });
  await gateway.closeAll();
});
