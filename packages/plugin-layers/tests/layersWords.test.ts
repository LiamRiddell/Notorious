/**
 * @module
 * The layers plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { LAYERS_WORDS } from "../words.ts";
import { LAYERS_PAGE } from "../src/layersPage.ts";
import { LAYERS_WORDS_PART } from "../src/layersWords.ts";

Deno.test("the layers plugin hands in its own words, which read in every language", async () => {
  assertEquals(LAYERS_PAGE.words, LAYERS_WORDS_PART);
  assertEquals(await pluginWordsProblems(LAYERS_WORDS_PART, LAYERS_WORDS), []);
});
