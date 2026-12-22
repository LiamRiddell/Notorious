/**
 * @module
 * The language in Storybook (ADR-0272, #1057): the toolbar's Language switch picks English, the
 * accented and longer pseudo-language that shows clipping and truncation, or the mirrored one that
 * writes the page right to left. The page's `lang` and `dir` follow, as they do in the app, and a
 * story can pin one in its own `globals`, so the accessibility check and the play function run it
 * in both themes like every other story.
 */

/**
 * The languages a story is drawn in, English first: the codes the translator knows as the pseudo
 * languages (`en-XA`, `ar-XB`).
 */
export const STORY_LANGUAGES = Object.freeze(["en", "en-XA", "ar-XB"] as const);

/**
 * A language's code.
 */
export type StoryLanguage = (typeof STORY_LANGUAGES)[number];

/**
 * The global the toolbar's switch sets, in Storybook's own shape.
 */
export const LANGUAGE_GLOBAL = Object.freeze({
  globalTypes: {
    language: {
      description: "The language the app speaks, with two pseudo-languages for checking layouts",
      toolbar: {
        title: "Language",
        icon: "globe",
        items: [
          { value: "en", title: "English" },
          { value: "en-XA", title: "Accented and longer" },
          { value: "ar-XB", title: "Mirrored, right to left" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { language: "en" },
});

/**
 * The language a global's value names; anything that is not one of them is English.
 */
export function languageOf(value: unknown): StoryLanguage {
  return STORY_LANGUAGES.find((code) => code === value) ?? "en";
}
