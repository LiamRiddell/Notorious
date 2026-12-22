/**
 * @module
 * The presentations plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { PRESENTATIONS_WORDS } from "../words.ts";
import { PRESENTATIONS_PAGE } from "../src/presentationsPage.ts";
import { PRESENTATIONS_WORDS_PART } from "../src/presentationsWords.ts";

Deno.test("the presentations plugin hands in its own words, which read in every language", async () => {
  assertEquals(PRESENTATIONS_PAGE.words, PRESENTATIONS_WORDS_PART);
  assertEquals(await pluginWordsProblems(PRESENTATIONS_WORDS_PART, PRESENTATIONS_WORDS), []);
});
