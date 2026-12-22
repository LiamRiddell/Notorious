/**
 * @module
 * The encryption plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { ENCRYPTION_WORDS } from "../words.ts";
import { ENCRYPTION_PAGE } from "../src/encryptionPage.ts";
import { ENCRYPTION_WORDS_PART } from "../src/encryptionWords.ts";

Deno.test("the encryption plugin hands in its own words, which read in every language", async () => {
  assertEquals(ENCRYPTION_PAGE.words, ENCRYPTION_WORDS_PART);
  assertEquals(await pluginWordsProblems(ENCRYPTION_WORDS_PART, ENCRYPTION_WORDS), []);
});
