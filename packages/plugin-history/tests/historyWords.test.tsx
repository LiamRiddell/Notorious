/**
 * @module
 * The history plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { HISTORY_WORDS } from "../words.ts";
import { HISTORY_PAGE } from "../src/historyPage.ts";
import { HISTORY_WORDS_PART } from "../src/historyWords.ts";
import { englishLeft, inLanguage } from "#plugin-words";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryBody } from "../src/historyPanel.tsx";

Deno.test("the history plugin hands in its own words, which read in every language", async () => {
  assertEquals(HISTORY_PAGE.words, HISTORY_WORDS_PART);
  assertEquals(await pluginWordsProblems(HISTORY_WORDS_PART, HISTORY_WORDS), []);
});

Deno.test("the history view says nothing in English in the accented language", async () => {
  const html = await inLanguage("en-XA", () =>
    renderToStaticMarkup(
      <HistoryBody
        state={{ standing: "failed", total: 0, changes: [], earlier: 0, problem: null }}
        selected={null}
        onSelect={() => {}}
      />,
    ));
  assertEquals(englishLeft(html, ["rec.hisFail"]), []);
});
