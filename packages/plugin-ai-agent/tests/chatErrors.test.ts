/**
 * @module
 * The words of a turn that ended without a reply (chatErrors.ts, ADR-0321): every code a turn can
 * end with has calm words in the catalog, a code this build does not know reads as the unexpected
 * line, and the only fact put in the sentence is the model's name. Hostile: prototype names as
 * codes and a model name that looks like markup.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { translate } from "../src/aiAgentWords.ts";
import { failureSentence, failureWords } from "../src/chatErrors.ts";

const CODES = [
  "model.unreachable",
  "model.rejected",
  "model.busy",
  "model.connection-lost",
  "model.no-answer",
  "model.stalled",
  "model.not-protocol",
  "model.too-large",
  "model.address-refused",
  "model.request-refused",
  "model.fenced",
  "model.tools-unsupported",
  "agent.step-limit",
  "chat.core",
  "chat.refused",
];

Deno.test("every code a turn can end with has its own calm sentence, and none asks the person to do anything alarming", () => {
  for (const code of CODES) {
    const sentence = failureSentence(code, "Llama", translate);
    assert(sentence.length > 20, code);
    assertFalse(sentence.includes("{"), `${code} leaves no placeholder`);
    assertFalse(/error|exception|stack|failed to/i.test(sentence), `${code}: ${sentence}`);
  }
});

Deno.test("an unreachable or unconfigured model points to Settings, Agents and offers to open it", () => {
  for (
    const code of ["model.unreachable", "model.rejected", "model.address-refused", "chat.refused"]
  ) {
    assertEquals(failureWords(code).settings, true, code);
    assertStringIncludes(failureSentence(code, "Llama", translate), "Settings, Agents");
  }
  assertStringIncludes(failureSentence("model.unreachable", "Llama", translate), "Llama");
  assertEquals(failureWords("chat.core").settings, false);
  assertEquals(failureWords("agent.step-limit").settings, false);
});

Deno.test("a key the provider refused is said as refused and kept, never as gone", () => {
  const sentence = failureSentence("provider.credential-refused", "Llama", translate);
  assertStringIncludes(sentence, "did not accept the key");
  assertStringIncludes(sentence, "Settings, Agents");
  assertFalse(/gone|lost/i.test(sentence));
  assertEquals(failureWords("provider.credential-refused").settings, true);
});

Deno.test("a busy or limiting server says to wait and try again, and does not send the person to the key", () => {
  const words = failureSentence("model.busy", "Llama", translate);
  assertStringIncludes(words, "Llama");
  assertStringIncludes(words, "try again");
  assertFalse(/key/i.test(words));
  assertEquals(failureWords("model.busy").settings, false);
});

Deno.test("a code this build does not know, none at all, and a prototype name read as the unexpected line", async () => {
  await expectPrototypeUntouched(() => {
    for (const code of [null, "", "unexpected", "model.future", ...PROTOTYPE_WORDS]) {
      assertEquals(failureWords(code).id, "agentChat.error.unexpected", String(code));
    }
    return Promise.resolve();
  });
});

Deno.test("the model's name is the one fact in a sentence and is text, never markup", () => {
  const sentence = failureSentence("model.unreachable", "<img src=x onerror=alert(1)>", translate);
  assertStringIncludes(sentence, "<img src=x onerror=alert(1)>");
  assertEquals(failureSentence("model.unreachable", "", translate).includes("undefined"), false);
});
