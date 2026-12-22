/**
 * @module
 * The banner for Code Mode pausing itself (#3429, ADR-0319): it says first that the work is safe,
 * says what paused and that it comes back by itself, takes its words from the catalog under the
 * error's code, and shows nothing while Code Mode runs.
 */
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { errorMessageKey } from "@notorious/validation/errors";
import { VAULT_MESSAGES } from "../src/messages/lazy/vault.ts";
import { CODE_MODE_PAUSED_WORDS, CodeModePausedBanner } from "../src/codeModePausedBanner.tsx";

/**
 * The text a person reads in `html`: its markup without its tags and their attributes.
 */
function readText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

Deno.test("its words are the catalog's under the error's code", () => {
  const base = errorMessageKey("codemode.pausing");
  assertEquals(base, "error.codemode.pausing");
  for (const key of Object.values(CODE_MODE_PAUSED_WORDS)) {
    assertStringIncludes(key, `${base}.`);
    assertEquals(typeof Object.getOwnPropertyDescriptor(VAULT_MESSAGES, key)?.value, "string", key);
  }
});

Deno.test("while paused the work is safe first, then what paused and that it comes back", () => {
  const text = readText(renderToStaticMarkup(<CodeModePausedBanner paused />));
  assertStringIncludes(text, "Your work is safe");
  assertStringIncludes(text, "Code Mode paused for a short while");
  assertStringIncludes(text, "starts again by itself");
  assertFalse(text.indexOf("Code Mode paused") < text.indexOf("Your work is safe"), "safe first");
  assertFalse(/codemode\.|stack|Error/.test(text), "no code and no trace");
});

Deno.test("while Code Mode runs there is no banner", () => {
  assertEquals(renderToStaticMarkup(<CodeModePausedBanner paused={false} />), "");
});
