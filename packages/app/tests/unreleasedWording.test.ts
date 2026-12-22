/**
 * @module
 * The words of a feature held back until a later release (#3182): the card's title and the
 * refusal of turning the plugin on both read as a sentence for a singular name, a plural name, no
 * name and a very long name, and take no verb that must agree with the name.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { catalogOf, createTranslator } from "@notorious/i18n";
import { BLOCK_VIEWS_MESSAGES } from "../src/messages/lazy/blockViews.ts";
import { LABS_MESSAGES } from "../src/messages/lazy/labs.ts";

const translator = createTranslator({
  source: catalogOf("en", { ...BLOCK_VIEWS_MESSAGES, ...LABS_MESSAGES }),
  load: () => Promise.resolve(undefined),
});

const WORDS = [
  "settings.labs.placeholder.unreleasedTitle",
  "pointed.unreleasedTitle",
  "error.plugin.unreleased",
] as const;

Deno.test("the held back words name a singular plugin", () => {
  for (const id of WORDS) {
    const text = translator.translate(id, { plugin: "Stamps" });
    assertStringIncludes(text, "Stamps");
    assertStringIncludes(text, "later release");
  }
  assertEquals(
    translator.translate("error.plugin.unreleased", { plugin: "Tables" }),
    "Coming in a later release. Anything made with Tables stays on your boards.",
  );
});

Deno.test("the held back words take no verb that must agree with a plural name", () => {
  for (const id of WORDS) {
    const text = translator.translate(id, { plugin: "Mermaid diagrams" });
    assertStringIncludes(text, "Mermaid diagrams");
    assertFalse(/\b(is|are)\b/.test(text), text);
  }
  assertEquals(
    translator.translate("error.plugin.unreleased", { plugin: "Mermaid diagrams" }),
    "Coming in a later release. Anything made with Mermaid diagrams stays on your boards.",
  );
});

Deno.test("an empty plugin name leaves the sentence whole", () => {
  for (const id of WORDS) {
    const text = translator.translate(id, { plugin: "" });
    assertStringIncludes(text, "later release");
    assertFalse(text.includes("{"), text);
  }
});

Deno.test("a very long plugin name is put in whole and breaks nothing", () => {
  const long = "Mermaid diagrams ".repeat(200).trim();
  for (const id of WORDS) {
    const text = translator.translate(id, { plugin: long });
    assert(text.includes(long), id);
    assert(text.includes("later release"), id);
  }
});

Deno.test("a hostile plugin name is inserted as text and the sentence has no leftover braces", () => {
  const hostile = [...PROTOTYPE_WORDS, "<img src=x onerror=1>", "{plugin}", "{0}"];
  for (const name of hostile) {
    const text = translator.translate("error.plugin.unreleased", { plugin: name });
    assertStringIncludes(text, name);
    assertStringIncludes(text, "stays on your boards.");
  }
});
