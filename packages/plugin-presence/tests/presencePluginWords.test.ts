/**
 * @module
 * The presence plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { PRESENCE_WORDS } from "../words.ts";
import { PRESENCE_PAGE } from "../src/presencePage.ts";
import { PRESENCE_WORDS_PART } from "../src/presenceWords.ts";
import { assertStringIncludes } from "@std/assert";
import { HOSTILE_TEXT } from "#plugin-words";
import { translate } from "../src/presenceWords.ts";

Deno.test("the presence plugin hands in its own words, which read in every language", async () => {
  assertEquals(PRESENCE_PAGE.words, PRESENCE_WORDS_PART);
  assertEquals(await pluginWordsProblems(PRESENCE_WORDS_PART, PRESENCE_WORDS), []);
});

Deno.test("who left following passes through as text, whatever it is", () => {
  for (const name of HOSTILE_TEXT) assertStringIncludes(translate("vf.left", { name }), name);
});
