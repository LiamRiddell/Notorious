/**
 * @module
 * The sync plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { SYNC_WORDS } from "../words.ts";
import { SYNC_PAGE } from "../src/syncPage.ts";
import { SYNC_WORDS_PART } from "../src/syncWords.ts";

Deno.test("the sync plugin hands in its own words, which read in every language", async () => {
  assertEquals(SYNC_PAGE.words, SYNC_WORDS_PART);
  assertEquals(await pluginWordsProblems(SYNC_WORDS_PART, SYNC_WORDS), []);
});
