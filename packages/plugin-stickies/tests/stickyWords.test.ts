/**
 * @module
 * The stickies plugin's words (ADR-0401), in every language: its slice is its own, handed to the
 * page by its words part, and the sticky's toolbar controls, its rail choices and flyout, its add
 * tool and its editor fields say them in the language shown each time they are read. Shown in the
 * accented pseudo-language, none of their English is left; the mirrored one writes the page right to
 * left; a size or a color passes into a message as text; and English reads as before.
 */
import { accent, inLanguage, PLUGIN_ENGLISH } from "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { STICKIES_WORDS } from "../words.ts";
import { STICKIES_PAGE } from "../src/stickiesPage.ts";
import { STICKY_WORDS } from "../src/stickyWords.ts";
import {
  STICKY_AUTHOR_SECTION,
  STICKY_FONT_STYLE_SECTION,
  STICKY_SHAPE_CHOICES,
  STICKY_SHAPE_SECTION,
  STICKY_SIZE_SECTION,
  STICKY_TAGS_SECTION,
} from "../src/stickyToolbar.ts";
import { STICKY_CHOICES, stickyFlyout } from "../src/stickyToolChoices.ts";
import { STICKY_VIEW } from "../src/stickyView.ts";

/**
 * The labels of the sticky's own toolbar controls and shape choices, read now.
 */
function toolbarLabels(): string[] {
  const sections = [
    STICKY_SHAPE_SECTION,
    STICKY_SIZE_SECTION,
    STICKY_AUTHOR_SECTION,
    STICKY_FONT_STYLE_SECTION,
    STICKY_TAGS_SECTION,
  ];
  return [
    ...sections.flatMap((section) => section.controls.map((control) => control.label)),
    ...STICKY_SHAPE_CHOICES.map((choice) => choice.label),
  ];
}

const TOOLBAR_IDS = [
  "bar.sticky.shape",
  "bar.sticky.size",
  "bar.sticky.showAuthor",
  "bar.sticky.fontStyle",
  "bar.sticky.tags",
  "bar.sticky.square",
  "bar.sticky.rectangle",
] as const;

Deno.test("the stickies plugin hands in its own words, which the app's catalog does not hold", () => {
  assertEquals(STICKIES_WORDS.plugin, "stickies");
  assertEquals(STICKIES_PAGE.words, STICKY_WORDS);
  for (const [id, english] of Object.entries(STICKIES_WORDS.english)) {
    assertEquals(PLUGIN_ENGLISH[id], english, id);
  }
  assertEquals(toolbarLabels(), TOOLBAR_IDS.map((id) => STICKIES_WORDS.english[id]));
});

Deno.test("the sticky's toolbar, add tool and fields say nothing in English in the accented language", async () => {
  const accented = await inLanguage("en-XA", () => ({
    toolbar: toolbarLabels(),
    tool: STICKY_VIEW.tool?.label,
    bulk: STICKY_VIEW.tool?.bulk,
  }));
  assertEquals(accented.toolbar, TOOLBAR_IDS.map((id) => accent(STICKIES_WORDS.english[id])));
  assertEquals(accented.tool, accent(STICKIES_WORDS.english["sticky.name"]));
  assertEquals(accented.bulk, accent(STICKIES_WORDS.english["sticky.bulk"]));
  // Read again in English, the declarations made once at load say English.
  assertEquals(toolbarLabels(), TOOLBAR_IDS.map((id) => STICKIES_WORDS.english[id]));
});

Deno.test("the rail's choices and flyout follow the language, their sizes and colors kept", async () => {
  const [first] = STICKY_CHOICES;
  assert(first !== undefined);
  const english = first.label;
  const shown = await inLanguage("ar-XB", (page) => ({
    page,
    label: first.label,
    flyout: stickyFlyout(first.id),
  }));
  assertEquals(shown.page.direction, "rtl", "the mirrored language writes right to left");
  assertFalse(shown.label === english, "the choice's words are not English");
  // One section of colors, with no heading (ADR-0461): the sizes and shapes are the bar's and the
  // menu's, not the flyout's.
  assertEquals(shown.flyout.length, 1);
  const [swatches] = shown.flyout;
  assertEquals(swatches?.label, "");
  // A swatch's name is a color's, accented, and never a size's letter.
  const items = Array.isArray(swatches?.items) ? swatches.items : [];
  const names = items.map((item) => typeof item === "string" ? item : item.label ?? "");
  assertEquals(names.length, 16);
  assertFalse(names.some((name) => name === ""), JSON.stringify(names));
  assertEquals(first.label, english, "English again after");
});

Deno.test("hostile: words read for a message with arguments never throw, whatever they are given", async () => {
  for (const code of ["en", "en-XA", "ar-XB"]) {
    const said = await inLanguage(code, () =>
      STICKY_WORDS.translate("tool.sticky.sizeAndName", {
        size: "<script>alert(1)</script>",
        name: "{count, plural, other {#}}",
      }));
    assertStringIncludes(said, "<script>alert(1)</script>", code);
    assertStringIncludes(said, "{count, plural, other {#}}", code);
  }
  assertEquals(
    STICKY_WORDS.translate("tool.sticky.sizeName", { size: "__proto__" }).length > 0,
    true,
  );
});
