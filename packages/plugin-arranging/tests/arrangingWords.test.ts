/**
 * @module
 * The arranging plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { ARRANGING_WORDS } from "../words.ts";
import { ARRANGING_PAGE } from "../src/arrangingPage.ts";
import { ARRANGING_WORDS_PART } from "../src/arrangingWords.ts";

Deno.test("the arranging plugin hands in its own words, which read in every language", async () => {
  assertEquals(ARRANGING_PAGE.words, ARRANGING_WORDS_PART);
  assertEquals(await pluginWordsProblems(ARRANGING_WORDS_PART, ARRANGING_WORDS), []);
});
