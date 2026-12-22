/**
 * @module
 * The stamps plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { STAMPS_WORDS } from "../words.ts";
import { STAMPS_PAGE } from "../src/stampsPage.ts";
import { STAMPS_WORDS_PART } from "../src/stampsWords.ts";

Deno.test("the stamps plugin hands in its own words, which read in every language", async () => {
  assertEquals(STAMPS_PAGE.words, STAMPS_WORDS_PART);
  assertEquals(await pluginWordsProblems(STAMPS_WORDS_PART, STAMPS_WORDS), []);
});
