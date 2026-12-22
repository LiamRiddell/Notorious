import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { PSEUDO_LANGUAGES } from "@notorious/i18n";
import { LANGUAGE_GLOBAL, languageOf, STORY_LANGUAGES } from "../configuration/language.ts";

Deno.test("language: the toolbar offers English and the two pseudo-languages, English first", () => {
  const items = LANGUAGE_GLOBAL.globalTypes.language.toolbar.items.map((item) => item.value);
  assertEquals(items, [...STORY_LANGUAGES]);
  assertEquals(LANGUAGE_GLOBAL.initialGlobals.language, "en");
  assertEquals(
    STORY_LANGUAGES.slice(1),
    PSEUDO_LANGUAGES.map((entry) => entry.code),
    "the pseudo-languages are the translator's",
  );
});

Deno.test("language: a code from the list is used; anything else is English", () => {
  for (const code of STORY_LANGUAGES) assertEquals(languageOf(code), code);
  for (
    const value of [
      ...VALUE_EDGES,
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
      "EN-XA",
      "fr",
      " en-XA",
    ]
  ) {
    assertEquals(languageOf(value), "en", typeof value);
  }
});
