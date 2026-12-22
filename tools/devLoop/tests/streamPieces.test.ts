import { assert, assertEquals } from "@std/assert";
import { claudeArguments } from "../claudeCommand.ts";
import { readStreamLine } from "../claudeStream.ts";

const delta = (extra: Record<string, unknown> = {}, text: unknown = "hel") =>
  JSON.stringify({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text } },
    parent_tool_use_id: null,
    ...extra,
  });

Deno.test("stream line: a text delta of the agent's own turn is its words", () => {
  assertEquals(readStreamLine(delta()), { kind: "text", text: "hel" });
});

Deno.test("stream line: a sub agent's delta, other deltas and odd shapes mean nothing", () => {
  const nothing = readStreamLine("{}");
  assertEquals(readStreamLine(delta({ parent_tool_use_id: "toolu_1" })), nothing);
  assertEquals(readStreamLine(delta({}, 5)), nothing);
  assertEquals(readStreamLine(delta({}, null)), nothing);
  assertEquals(
    readStreamLine(JSON.stringify({
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "input_json_delta", text: "x" } },
      parent_tool_use_id: null,
    })),
    nothing,
  );
  assertEquals(readStreamLine(JSON.stringify({ type: "stream_event", event: "x" })), nothing);
  assertEquals(readStreamLine("not json"), nothing);
});

Deno.test("claude arguments: partial messages are asked for only when a step streams its answer", () => {
  assert(!claudeArguments(false, "settings.json").includes("--include-partial-messages"));
  assert(
    claudeArguments(false, "settings.json", undefined, true).includes("--include-partial-messages"),
  );
});
