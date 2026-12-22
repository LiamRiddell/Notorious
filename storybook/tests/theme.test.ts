/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { applyTheme, STORY_THEMES, THEME_GLOBAL, themeOf } from "../configuration/theme.ts";

/**
 * A root element that remembers its attributes and counts the writes.
 */
function fakeRoot(start: string | null = null) {
  const attributes = new Map<string, string>();
  if (start !== null) attributes.set("data-theme", start);
  let writes = 0;
  return {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      writes++;
      attributes.set(name, value);
    },
    writes: () => writes,
  };
}

Deno.test("theme: the toolbar offers light and dark, light first", () => {
  assertEquals([...STORY_THEMES], ["light", "dark"]);
  const items = THEME_GLOBAL.globalTypes.theme.toolbar.items.map((item) => item.value);
  assertEquals(items, ["light", "dark"]);
  assertEquals(THEME_GLOBAL.initialGlobals.theme, "light");
});

Deno.test("theme: only dark is dark; anything else is light", () => {
  assertEquals(themeOf("dark"), "dark");
  assertEquals(themeOf("light"), "light");
  for (
    const value of [
      ...VALUE_EDGES,
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
      "Dark",
      " dark",
    ]
  ) {
    assertEquals(themeOf(value), "light", typeof value);
  }
});

Deno.test("theme: the attribute is written only when the theme changes", () => {
  const root = fakeRoot();
  assertEquals(applyTheme(root, "dark"), "dark");
  assertEquals(root.getAttribute("data-theme"), "dark");
  applyTheme(root, "dark");
  assertEquals(root.writes(), 1);
  assertEquals(applyTheme(root, "__proto__"), "light");
  assertEquals(root.getAttribute("data-theme"), "light");
  assertEquals(root.writes(), 2);
  const already = fakeRoot("light");
  applyTheme(already, undefined);
  assertEquals(already.writes(), 0);
});
