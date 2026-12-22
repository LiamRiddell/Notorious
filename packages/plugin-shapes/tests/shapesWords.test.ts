/**
 * @module
 * The shapes plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { SHAPES_WORDS } from "../words.ts";
import { SHAPES_PAGE } from "../src/shapesPage.ts";
import { SHAPES_WORDS_PART } from "../src/shapesWords.ts";
import { accent, inLanguage } from "#plugin-words";
import { assert } from "@std/assert";
import { SHAPE_TYPES } from "@notorious/protocol";
import {
  SHAPE_CATEGORIES,
  SHAPE_CHOICES,
  shapeCategoryName,
  shapeName,
} from "../src/shapeToolChoices.ts";
import { translate } from "../src/shapesWords.ts";

Deno.test("the shapes plugin hands in its own words, which read in every language", async () => {
  assertEquals(SHAPES_PAGE.words, SHAPES_WORDS_PART);
  assertEquals(await pluginWordsProblems(SHAPES_WORDS_PART, SHAPES_WORDS), []);
});

Deno.test("the tool rail's shape choices and their categories are said in the language shown", async () => {
  const labels = () => SHAPE_CHOICES.map((choice) => choice.label);
  const english = labels();
  assert(english.length >= 5);
  assertEquals(await inLanguage("en-XA", labels), english.map(accent));
  const categories = (): string[] =>
    [...new Set(SHAPE_CHOICES.map((choice) => choice.category))]
      .flatMap((category) => category === undefined ? [] : [category]);
  assertEquals(categories(), ["Basic", "Flowchart", "UML", "Network", "BPMN", "Wireframe"]);
  assertEquals(
    await inLanguage("en-XA", categories),
    ["Basic", "Flowchart", "UML", "Network", "BPMN", "Wireframe"].map(accent),
  );
});

Deno.test("every outline and every category has a name in its message, none falls back to its key", async () => {
  const names =
    (): string[] => [...SHAPE_TYPES.map(shapeName), ...SHAPE_CATEGORIES.map(shapeCategoryName)];
  const english = names();
  for (const name of english) assert(!/[_{}]/.test(name) && name !== "", name);
  assert(new Set(english.slice(0, SHAPE_TYPES.length)).size >= 118, "names differ");
  assertEquals(await inLanguage("en-XA", names), english.map(accent));
  // A key no message knows is shown as it is, never a crash or another name.
  for (const word of ["", "__proto__", "constructor", "<b>x</b>"]) {
    assertEquals(translate("tool.shape.name", { category: "Basic", shape: word }), word);
    assertEquals(translate("tool.shape.name", { category: word, shape: "star" }), "star");
    assertEquals(translate("tool.shape.bpmnEventName", { shape: word }), word);
    assertEquals(translate("tool.shape.bpmnSymbolName", { shape: word }), word);
  }
});
