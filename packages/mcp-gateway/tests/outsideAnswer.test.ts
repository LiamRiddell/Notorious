/**
 * What an outside client is sent for a tool's answer: an error result of a tool that advertises an
 * `outputSchema` loses its `structuredContent`, and nothing else changes, whatever shape the
 * message, the result or the tool's name has.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { outsideAnswer, REFUSAL_META } from "../src/outsideAnswer.ts";
import { errorResponse, type Incoming, resultResponse } from "../src/jsonRpc.ts";
import type { Tool } from "../src/tools.ts";

const SHAPED: Tool = {
  name: "board_find",
  title: "Find",
  description: "Finds.",
  inputSchema: { type: "object" },
  outputSchema: { type: "object" },
  annotations: { readOnlyHint: true },
};
const { outputSchema: _output, ...WITHOUT_OUTPUT } = SHAPED;
const PLAIN: Tool = { ...WITHOUT_OUTPUT, name: "board_block_add" };

/**
 * A `tools/call` of `name`.
 */
function calling(name: unknown): Incoming {
  return { kind: "request", request: { id: 1, method: "tools/call", params: { name } } };
}

const REFUSAL = {
  content: [{ type: "text", text: "Refused (not_allowed): no" }],
  structuredContent: { code: "not_allowed", message: "no", locks: [], retryAfter: null },
  isError: true,
};

Deno.test("outsideAnswer: a refusal of a tool with an output schema loses its structured content", () => {
  const sent = outsideAnswer(calling("board_find"), resultResponse(1, REFUSAL), () => [SHAPED]);
  assert(sent !== null && "result" in sent);
  assertEquals(sent.result, {
    content: REFUSAL.content,
    isError: true,
    _meta: { [REFUSAL_META]: REFUSAL.structuredContent },
  });
});

Deno.test("outsideAnswer: a refusal of a tool with none keeps it, as does a success", () => {
  const refusal = resultResponse(1, REFUSAL);
  assertEquals(outsideAnswer(calling("board_block_add"), refusal, () => [PLAIN]), refusal);
  const success = resultResponse(1, { content: [], structuredContent: { seq: 1 } });
  assertEquals(outsideAnswer(calling("board_find"), success, () => [SHAPED]), success);
});

Deno.test("outsideAnswer: other messages and other answers pass through, and ask for no tools", () => {
  const never = () => {
    throw new Error("the tools are not asked for");
  };
  const refusal = resultResponse(1, REFUSAL);
  const listing: Incoming = {
    kind: "request",
    request: { id: 1, method: "tools/list", params: {} },
  };
  assertEquals(outsideAnswer(listing, refusal, never), refusal);
  assertEquals(outsideAnswer(calling("board_find"), null, never), null);
  const failure = errorResponse(1, -32602, "unknown tool");
  assertEquals(outsideAnswer(calling("board_find"), failure, never), failure);
  const note: Incoming = { kind: "notification", notification: { method: "x", params: {} } };
  assertEquals(outsideAnswer(note, refusal, never), refusal);
  const odd = resultResponse(1, null);
  assertEquals(outsideAnswer(calling("board_find"), odd, never), odd);
});

Deno.test("outsideAnswer: a tool name that is not text or is a prototype word matches no tool", async () => {
  const refusal = resultResponse(1, REFUSAL);
  await expectPrototypeUntouched(() => {
    for (const name of [5, null, {}, [], ...PROTOTYPE_WORDS]) {
      assertEquals(outsideAnswer(calling(name), refusal, () => [SHAPED]), refusal);
    }
  });
});
