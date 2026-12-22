/**
 * @module
 * The tables plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { TABLES_WORDS } from "../words.ts";
import { TABLES_PAGE } from "../src/tablesPage.ts";
import { TABLES_WORDS_PART } from "../src/tablesWords.ts";

Deno.test("the tables plugin hands in its own words, which read in every language", async () => {
  assertEquals(TABLES_PAGE.words, TABLES_WORDS_PART);
  assertEquals(await pluginWordsProblems(TABLES_WORDS_PART, TABLES_WORDS), []);
});
