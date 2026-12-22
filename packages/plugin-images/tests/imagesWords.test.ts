/**
 * @module
 * The images plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every message reads as its English, accented in the accented and mirrored
 * pseudo-languages, the page written right to left in the mirrored one, and a message with
 * arguments carries text people typed as text, hostile or not, and never throws.
 */
import { pluginWordsProblems } from "#plugin-words";
import { assertEquals } from "@std/assert";
import { IMAGES_WORDS } from "../words.ts";
import { IMAGES_PAGE } from "../src/imagesPage.ts";
import { IMAGES_WORDS_PART } from "../src/imagesWords.ts";
import { inLanguage } from "#plugin-words";
import { IMAGE_VIEW } from "../src/imageView.ts";

Deno.test("the images plugin hands in its own words, which read in every language", async () => {
  assertEquals(IMAGES_PAGE.words, IMAGES_WORDS_PART);
  assertEquals(await pluginWordsProblems(IMAGES_WORDS_PART, IMAGES_WORDS), []);
});

Deno.test("the image's toolbar keeps its command names while its words change", async () => {
  const commands = () =>
    IMAGE_VIEW.toolbar.flatMap((section) =>
      section.controls.map((control) =>
        "command" in control.action ? control.action.command : control.id
      )
    );
  const english = commands();
  assertEquals(await inLanguage("en-XA", commands), english, "only what a person reads moves");
  assertEquals(await inLanguage("ar-XB", commands), english);
});
