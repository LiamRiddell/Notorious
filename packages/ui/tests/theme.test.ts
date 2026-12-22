import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  color,
  COLOR_TOKENS,
  isColor,
  SHADOW_TOKENS,
  ThemeError,
  THEMES,
  tokensCss,
  TYPE_TOKENS,
} from "../module.ts";

const kitCss = await Deno.readTextFile(new URL("../tokens/tokens.css", import.meta.url));
const names = Object.keys(COLOR_TOKENS).filter(isColor);

Deno.test("theme: the CSS is the kit's tokens.css, byte for byte", () => {
  assertEquals(tokensCss(), kitCss);
  assertEquals(tokensCss({}), kitCss);
  assertEquals(tokensCss({ followSystem: false }), kitCss);
});

Deno.test("theme: following the system adds the dark theme under a media query, and only that", () => {
  const css = tokensCss({ followSystem: true });
  const media = css.match(/@media \(prefers-color-scheme: dark\) \{[\s\S]*?\n\}\n/)?.[0] ?? "";
  assertStringIncludes(media, `:root:not([data-theme="light"]) {`);
  assertEquals(css.replace(media, ""), kitCss);
  const dark = kitCss.match(/\[data-theme="dark"\] \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
  for (const line of dark.split("\n")) assertStringIncludes(media, `  ${line.trim()}`);
});

Deno.test("theme: the two changes since the first density PR are in", () => {
  assertEquals(color("secondary-hover", "light"), "#e6e4e0");
  assertEquals(color("secondary-hover", "dark"), "#2a2a2f");
  assertStringIncludes(kitCss, "--secondary-hover: #e6e4e0;");
});

Deno.test("theme: color() follows references in the theme asked for", () => {
  assertEquals(color("card-foreground", "light"), "#0a0a0a");
  assertEquals(color("card-foreground", "dark"), "#f4f4f1");
  // chart-1 is {signal}, which differs by theme; success is a reference to a reference.
  assertEquals(color("chart-1", "light"), color("signal", "light"));
  assertEquals(color("chart-1", "dark"), "#ff6a47");
  assertEquals(color("success", "dark"), color("tone-green-fg", "dark"));
  // The window's close button is Windows' own red in both themes.
  assertEquals(color("caption-close", "light"), color("caption-close", "dark"));
});

Deno.test("theme: every color ends at a value in both themes", () => {
  for (const theme of THEMES) {
    for (const name of names) {
      const value = color(name, theme);
      assert(/^(#[0-9a-f]{6}|rgba\([\d., ]+\))$/.test(value), `${name} ${theme}: ${value}`);
    }
  }
});

Deno.test("theme: a reference is declared again under dark, so a dark subtree resolves it there", () => {
  const dark = kitCss.match(/\[data-theme="dark"\] \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
  for (const [name, value] of Object.entries(COLOR_TOKENS)) {
    const declared = dark.includes(`  --${name}: `);
    if (typeof value === "string") {
      assertEquals(declared, value.startsWith("{"), name);
    } else assert(declared, name);
  }
  for (const name of Object.keys(SHADOW_TOKENS)) assertStringIncludes(dark, `--${name}: `);
});

Deno.test("theme: a type style is a class with its family", () => {
  assertStringIncludes(
    kitCss,
    ".text-figure { font-family: var(--font-mono); font-size: 32px; line-height: 40px; " +
      "font-weight: 500; letter-spacing: -0.02em; }",
  );
  assertEquals(TYPE_TOKENS["text-body"].family, "sans");
});

Deno.test("theme: refuses an unknown color or theme by name", () => {
  // Names and options the types forbid go in as a hostile caller's would.
  const refused = (run: () => unknown, message: string) => assertThrows(run, ThemeError, message);
  refused(() => Reflect.apply(color, undefined, ["nope", "light"]), `no color "nope"`);
  refused(() => Reflect.apply(color, undefined, ["card", "sepia"]), `no theme "sepia"`);
  refused(() => Reflect.apply(tokensCss, undefined, [null]), "options object");
});

Deno.test("theme: hostile: inherited names are not colors, and nothing reaches the prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(isColor(word), false, word);
      assertThrows(() => Reflect.apply(color, undefined, [word, "light"]), ThemeError);
      assertThrows(() => Reflect.apply(color, undefined, ["card", word]), ThemeError);
    }
    for (const value of VALUE_EDGES) {
      assertEquals(isColor(value), false);
      assertThrows(() => Reflect.apply(color, undefined, [value, "dark"]), ThemeError);
    }
    // A reference-shaped name is not followed: only names in the table are.
    assertThrows(() => Reflect.apply(color, undefined, ["{foreground}", "light"]), ThemeError);
  });
});

Deno.test("theme: hostile: the tables are frozen all the way down", () => {
  for (const table of [COLOR_TOKENS, SHADOW_TOKENS, TYPE_TOKENS]) {
    assert(Object.isFrozen(table));
    for (const value of Object.values(table)) {
      if (typeof value === "object") assert(Object.isFrozen(value));
    }
  }
  assert(Object.isFrozen(THEMES));
});

Deno.test("theme: no stray text in the CSS, and it is quick to build", () => {
  const start = performance.now();
  for (let i = 0; i < 200; i++) tokensCss({ followSystem: i % 2 === 0 });
  assertFasterThan(performance.now() - start, 1000, "200 builds in under a second");
  const css = tokensCss({ followSystem: true });
  assert(!/undefined|NaN|null|\[object|\{[a-z]/.test(css.replace(/ \{\n/g, "")));
  assertEquals(css.match(/<|\\/g), null, "nothing that could close a style element");
});
