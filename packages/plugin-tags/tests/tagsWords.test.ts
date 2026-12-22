/**
 * @module
 * The tags plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { TAGS_WORDS } from "../words.ts";
import { TAGS_PAGE } from "../src/tagsPage.ts";
import { TAGS_WORDS_PART } from "../src/tagsWords.ts";
import { accent, HOSTILE_TEXT, inLanguage } from "#plugin-words";
import { assertStringIncludes } from "@std/assert";
import { carriedBy, tagRows } from "../src/tagsPanel.tsx";
import { translate } from "../src/tagsWords.ts";

Deno.test("the tags plugin hands in its own words, which read in every language", async () => {
  assertEquals(TAGS_PAGE.words, TAGS_WORDS_PART);
  assertEquals(await pluginWordsProblems(TAGS_WORDS_PART, TAGS_WORDS), []);
});

Deno.test("tag rows name their checks and the create row with the person's words, in every language", async () => {
  assertEquals(carriedBy({ ids: ["a"], carried: [[]] }, "t"), "none");
  const labels = (query: string) =>
    tagRows([], { ids: ["a"], carried: [[]] }, query).map((row) =>
      typeof row === "string" ? row : typeof row.label === "string" ? row.label : ""
    );
  assertEquals(labels("Ideas"), ['Create "Ideas"']);
  assertEquals(labels(""), ["No tags yet"]);
  assertEquals(await inLanguage("en-XA", () => labels("")), [accent("No tags yet")]);
  const created = await inLanguage("ar-XB", () => labels("Ideas"));
  assertStringIncludes(created[0] ?? "", "Ideas");
  for (const name of HOSTILE_TEXT) assertStringIncludes(translate("tag.create", { name }), name);
});
