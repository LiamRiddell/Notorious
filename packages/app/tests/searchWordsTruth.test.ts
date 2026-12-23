/**
 * @module
 * The words about search say only what a person's search does (#3983): boards and projects by
 * name, notes on any board when the panel can ask the core, commands in the palette, and text on
 * the open board with Find. Names-only words never claim notes, and the palette, which searches
 * commands alone, never claims the vault.
 */
import { assert, assertStringIncludes } from "@std/assert";
import { CORE_MESSAGES } from "../src/messages/core.ts";
import { LABS_MESSAGES } from "../src/messages/lazy/labs.ts";
import { PALETTE_MESSAGES } from "../src/messages/lazy/palette.ts";

Deno.test("search words: the palette and the names-only answer never claim notes or the vault", () => {
  for (
    const words of [
      CORE_MESSAGES["navPanel.noNames"],
      CORE_MESSAGES["navPanel.search"],
      PALETTE_MESSAGES["palette.noMatch"],
      PALETTE_MESSAGES["palette.empty"],
    ]
  ) assert(!/across the vault|every board|all boards/i.test(words), words);
});

Deno.test("search words: each empty answer says what was searched", () => {
  assertStringIncludes(CORE_MESSAGES["navPanel.noNames"], "name");
  assertStringIncludes(PALETTE_MESSAGES["palette.noMatch"], "commands");
  assertStringIncludes(PALETTE_MESSAGES["palette.empty"], "not the text");
  assertStringIncludes(CORE_MESSAGES["navPanel.searchNotes"], "notes");
  assertStringIncludes(LABS_MESSAGES["settings.labs.search.description"], "by name");
});
