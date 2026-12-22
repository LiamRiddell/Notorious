/**
 * @module
 * The voting plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { VOTING_WORDS } from "../words.ts";
import { VOTING_PAGE } from "../src/votingPage.ts";
import { VOTING_WORDS_PART } from "../src/votingWords.ts";
import { translate } from "../src/votingWords.ts";

Deno.test("the voting plugin hands in its own words, which read in every language", async () => {
  assertEquals(VOTING_PAGE.words, VOTING_WORDS_PART);
  assertEquals(await pluginWordsProblems(VOTING_WORDS_PART, VOTING_WORDS), []);
});

Deno.test("a vote's summary follows the plural rule, and a missing value is shown as written", () => {
  assertEquals(
    translate("vot.summary", { left: 3, dots: 5, done: 1, voters: 3 }),
    "3 of 5 dots left, 1 of 3 people done",
  );
  assertEquals(
    translate("vot.summary", { left: 0, dots: 1, done: 1, voters: 1 }),
    "0 of 1 dot left, 1 of 1 person done",
  );
  assertEquals(translate("vot.summary"), "{left} of 0 dots left, {done} of 0 people done");
});
