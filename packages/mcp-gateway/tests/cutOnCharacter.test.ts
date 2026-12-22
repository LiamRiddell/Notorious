/**
 * @module
 * What the gateway shortens it shortens on a character boundary: a kept answer's text, the message of
 * a JSON-RPC error that may quote a name the agent sent, and the quoted names of a refusal. An emoji
 * is two UTF-16 units, and a cut between them leaves half of it behind.
 */
import { assert, assertEquals } from "@std/assert";
import { errorResponse } from "../src/jsonRpc.ts";
import { KEPT_STRING, keptResult } from "../src/keptAnswers.ts";

const EMOJI = String.fromCodePoint(0x1f600);

Deno.test("gateway cuts: a kept answer's text is cut before an emoji that straddles its limit", () => {
  // The emoji starts at unit KEPT_STRING - 1, so a cut at KEPT_STRING would keep only its first half.
  const text = "a".repeat(KEPT_STRING - 1) + EMOJI + "tail";
  const kept = keptResult({ content: [{ type: "text", text }] });
  const shown = kept.content[0]?.text ?? "";
  assert(shown.isWellFormed());
  assert(shown.startsWith("a".repeat(KEPT_STRING - 1)));
  assert(!shown.includes(EMOJI));
});

Deno.test("gateway cuts: an error's message is cut before an emoji that straddles 2,000 units", () => {
  const response = errorResponse(1, -32601, "m".repeat(1_999) + EMOJI + "tail");
  const message = "error" in response ? response.error.message : "";
  assertEquals(message.length, 1_999);
  assert(message.isWellFormed());
});

Deno.test("gateway cuts: short text and ordinary text are left whole", () => {
  const plain = errorResponse(1, -32600, "no method x");
  assertEquals("error" in plain ? plain.error.message : "", "no method x");
  const kept = keptResult({ content: [{ type: "text", text: `plain ${EMOJI}` }] });
  assertEquals(kept.content[0]?.text, `plain ${EMOJI}`);
});
