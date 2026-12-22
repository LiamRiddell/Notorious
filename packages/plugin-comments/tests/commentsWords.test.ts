/**
 * @module
 * The comments plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { COMMENTS_WORDS } from "../words.ts";
import { COMMENTS_PAGE } from "../src/commentsPage.ts";
import { COMMENTS_WORDS_PART } from "../src/commentsWords.ts";
import { assert, assertStringIncludes } from "@std/assert";
import { HOSTILE_TEXT } from "#plugin-words";
import { translate } from "../src/commentsWords.ts";

Deno.test("the comments plugin hands in its own words, which read in every language", async () => {
  assertEquals(COMMENTS_PAGE.words, COMMENTS_WORDS_PART);
  assertEquals(await pluginWordsProblems(COMMENTS_WORDS_PART, COMMENTS_WORDS), []);
});

Deno.test("a thread's count of replies follows the plural rule, and its names pass through as text", () => {
  const replies = (count: number) => translate("thr.delRep", { count });
  assertEquals(replies(1), "Delete this thread and its 1 reply?");
  assertEquals(replies(2), "Delete this thread and its 2 replies?");
  assertEquals(replies(0), "Delete this thread and its 0 replies?");
  assert(replies(1_000_000_000).startsWith("Delete this thread and its 1"));
  for (const name of HOSTILE_TEXT) assertStringIncludes(translate("thr.thread", { name }), name);
  assertEquals(
    translate("thr.thread"),
    "Comment thread by {name}",
    "a missing value, never a crash",
  );
});
