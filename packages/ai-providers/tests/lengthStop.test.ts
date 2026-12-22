/**
 * @module
 * A reply the model's length limit cut short (issue #3920), through each request shape the adapter
 * speaks: OpenAI-style servers say `finish_reason: "length"` and Anthropic says
 * `stop_reason: "max_tokens"`, and both must end the turn as answered but marked truncated, so the
 * chat can say the reply is not finished. A call cut in the middle is never run, is refused with a
 * sentence that is true of it, and the model is not asked again for the same limit.
 */
import { assertEquals } from "@std/assert";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";
import { collect, MOVE_TOOL_REQUEST, providerFor, textOf } from "./support.ts";
import type { SdkKind } from "../src/sdkAdapter.ts";
import { MAX_TURN_STEPS } from "../src/providerTypes.ts";
import { UNREADABLE_CALL_SENTENCE } from "../src/turnRunner.ts";

interface Shape {
  readonly name: string;
  readonly kind: SdkKind;
  readonly text: string;
  readonly said: string;
  readonly cutCall: string;
}

const SHAPES: readonly Shape[] = [
  {
    name: "OpenAI style",
    kind: "openai-compatible",
    text: "openaiLength.sse",
    said: "The board has three",
    cutCall: "openaiToolCallCut.sse",
  },
  {
    name: "Anthropic",
    kind: "anthropic",
    text: "anthropicLength.sse",
    said: "Hello wor",
    cutCall: "anthropicToolCallCut.sse",
  },
];

for (const shape of SHAPES) {
  Deno.test(`${shape.name}: words cut at the length limit end answered and marked truncated`, async () => {
    const server = startFixtureServer(() => fixtureAnswer(shape.text, { pieceSize: 23 }));
    try {
      const { provider } = providerFor(server.address, shape.kind, "key-for-the-test");
      const { events, calls, error } = await collect(provider, MOVE_TOOL_REQUEST, MAX_TURN_STEPS);
      assertEquals(error, undefined);
      assertEquals(textOf(events), shape.said);
      assertEquals(calls, []);
      assertEquals(events.at(-1), { type: "end", outcome: "answered", truncated: "length" });
    } finally {
      await server.close();
    }
  });

  Deno.test(`${shape.name}: a call cut off is refused as unreadable, never run, and the model is asked once`, async () => {
    const server = startFixtureServer(() => fixtureAnswer(shape.cutCall, { pieceSize: 17 }));
    try {
      const { provider } = providerFor(server.address, shape.kind, "key-for-the-test");
      const { events, calls, error } = await collect(provider, MOVE_TOOL_REQUEST, MAX_TURN_STEPS);
      assertEquals(error, undefined);
      assertEquals(calls, []);
      assertEquals(server.requests.length, 1, "asking again would only meet the same limit");
      const refused = events.filter((event) => event.type === "step.end");
      assertEquals(refused.length, 1);
      assertEquals(
        refused[0]?.type === "step.end" && refused[0].sentence,
        UNREADABLE_CALL_SENTENCE,
      );
      assertEquals(events.at(-1), { type: "end", outcome: "answered", truncated: "length" });
    } finally {
      await server.close();
    }
  });
}

Deno.test("a reply that finishes by itself is not marked truncated, whatever its shape", async () => {
  for (
    const [kind, text] of [["openai-compatible", "openaiText.sse"], [
      "anthropic",
      "anthropicText.sse",
    ]] as const
  ) {
    const server = startFixtureServer(() => fixtureAnswer(text));
    try {
      const { provider } = providerFor(server.address, kind, "key-for-the-test");
      const { events } = await collect(provider, MOVE_TOOL_REQUEST, MAX_TURN_STEPS);
      assertEquals(events.at(-1), { type: "end", outcome: "answered" });
    } finally {
      await server.close();
    }
  }
});
