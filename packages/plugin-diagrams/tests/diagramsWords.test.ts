/**
 * @module
 * The diagrams plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { DIAGRAMS_WORDS } from "../words.ts";
import { DIAGRAMS_PAGE } from "../src/diagramsPage.ts";
import { DIAGRAMS_WORDS_PART } from "../src/diagramsWords.ts";

Deno.test("the diagrams plugin hands in its own words, which read in every language", async () => {
  assertEquals(DIAGRAMS_PAGE.words, DIAGRAMS_WORDS_PART);
  assertEquals(await pluginWordsProblems(DIAGRAMS_WORDS_PART, DIAGRAMS_WORDS), []);
});
