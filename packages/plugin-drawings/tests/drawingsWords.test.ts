/**
 * @module
 * The drawings plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { DRAWINGS_WORDS } from "../words.ts";
import { DRAWINGS_PAGE } from "../src/drawingsPage.ts";
import { DRAWINGS_WORDS_PART } from "../src/drawingsWords.ts";
import { accent, inLanguage } from "#plugin-words";
import { PEN_CHOICES } from "../src/penChoices.ts";

Deno.test("the drawings plugin hands in its own words, which read in every language", async () => {
  assertEquals(DRAWINGS_PAGE.words, DRAWINGS_WORDS_PART);
  assertEquals(await pluginWordsProblems(DRAWINGS_WORDS_PART, DRAWINGS_WORDS), []);
});

Deno.test("the Pen flyout's choices are said in the language shown, their ids kept", async () => {
  const read = () => PEN_CHOICES.map((choice) => [choice.id, choice.label] as const);
  const english = read();
  const accented = await inLanguage("en-XA", read);
  assertEquals(accented, english.map(([id, label]) => [id, accent(label)] as const));
  assertEquals(read(), english, "English again after");
});
