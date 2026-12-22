/**
 * @module
 * The connectors plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { CONNECTORS_WORDS } from "../words.ts";
import { CONNECTORS_PAGE } from "../src/connectorsPage.ts";
import { CONNECTORS_WORDS_PART } from "../src/connectorsWords.ts";
import { accent, inLanguage } from "#plugin-words";
import { labelCut } from "../src/labelEdit.ts";
import { translate } from "../src/connectorsWords.ts";

Deno.test("the connectors plugin hands in its own words, which read in every language", async () => {
  assertEquals(CONNECTORS_PAGE.words, CONNECTORS_WORDS_PART);
  assertEquals(await pluginWordsProblems(CONNECTORS_WORDS_PART, CONNECTORS_WORDS), []);
});

Deno.test("a line label's count of characters follows the plural rule, at 0, 1, 2 and in the accented language", async () => {
  const cut = (max: number) => translate("edit.labelCut", { max });
  assertEquals(cut(1), "A label holds at most 1 character");
  assertEquals(cut(2), "A label holds at most 2 characters");
  assertEquals(cut(0), "A label holds at most 0 characters");
  assertEquals(labelCut().startsWith("A label holds at most "), true);
  assertEquals(
    await inLanguage("en-XA", () => cut(1)),
    accent("A label holds at most 1 character"),
  );
  // A word no message knows is shown as it is.
  for (const word of ["", "__proto__", "constructor", "<b>x</b>"]) {
    assertEquals(translate("line.word", { word }), word);
  }
});
