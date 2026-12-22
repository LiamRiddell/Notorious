/**
 * @module
 * What the page says for a refusal (ADR-0312, #1057): every code the protocol defines has a
 * catalog sentence, the sentence follows the language shown, a code the page does not know shows
 * the core's own sentence, and hostile codes and sentences are never trusted.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { accent } from "@notorious/i18n";
import { REFUSAL_CODES } from "@notorious/protocol";
import { appTranslator } from "../src/language.ts";
import { refusalMessage } from "../src/refusalMessages.ts";

Deno.test("refusal messages: every refusal code but not_allowed has its own English sentence", () => {
  const seen = new Set<string>();
  for (const code of REFUSAL_CODES.filter((one) => one !== "not_allowed")) {
    const said = refusalMessage(code, "the core's words");
    assertNotEquals(said, "", code);
    assertNotEquals(said, "the core's words", code);
    assert(!seen.has(said) || code === "locked_block", `${code} has a sentence of its own`);
    seen.add(said);
  }
});

Deno.test("refusal messages: not_allowed keeps the core's reason", () => {
  assertEquals(
    refusalMessage("not_allowed", "This board was updated by a newer version"),
    "This board was updated by a newer version",
  );
});

Deno.test("refusal messages: a code the page does not know keeps the core's sentence", () => {
  assertEquals(refusalMessage("from_a_newer_core", "Try the other door"), "Try the other door");
  assertEquals(refusalMessage("", ""), "");
});

Deno.test("refusal messages: prototype words and look-alikes are not codes", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(refusalMessage(word, "kept"), "kept", word);
  for (const look of ["locked​", "LOCKED", "lоcked", " locked", "locked "]) {
    assertEquals(refusalMessage(look, "kept"), "kept", look);
  }
});

Deno.test("refusal messages: the sentence follows the language shown", async () => {
  try {
    await appTranslator.use("en-XA");
    const shown = refusalMessage("stale", "English");
    assertEquals(shown, accent("The board changed while this was planned"));
    assertEquals(refusalMessage("nope", "English"), "English");
  } finally {
    await appTranslator.use("en");
  }
});
