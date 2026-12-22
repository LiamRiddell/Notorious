/**
 * @module
 * The kit is read from the page only when its build left it there whole, the globals lent for
 * the load are set and taken back without casts, and a color is followed to its value without
 * claiming a token or a reference is there. Ordinary, boundary and hostile values.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { isNuiKit, KitLoadError, Nui } from "../kit.ts";
import { loadedKit } from "../src/kitShape.ts";
import { color, ThemeError } from "../src/theme.ts";
import { densityCss } from "../src/density.ts";

Deno.test("kit: the loaded kit is the build's, with its helpers and components", () => {
  assert(isNuiKit(Nui));
  assertEquals(typeof Nui.Icon, "function");
  assertEquals(loadedKit({ Nui }), Nui);
  // The window lent for the load is taken back; React stays for the components.
  assertEquals(Reflect.get(globalThis, "window"), undefined);
  assert(Reflect.get(globalThis, "React") !== undefined);
});

Deno.test("kit: hostile: anything that is not the kit is refused by name", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      assertFalse(isNuiKit(value), typeof value);
      const error = assertThrows(() => loadedKit({ Nui: value }), KitLoadError);
      assertEquals(error.message, "the kit's build did not set up Nui; run deno task kit:sync");
    }
    assertThrows(() => loadedKit({}), KitLoadError);
    assertFalse(isNuiKit({ utils: {}, Icon: "icon" }));
    assertFalse(isNuiKit({ utils: null, Icon: () => null }));
    assertFalse(isNuiKit({ Icon: () => null }));
    assert(isNuiKit({ utils: {}, Icon: () => null }));
    // A kit the scope only inherits is still read, as a browser's window inherits its globals.
    assert(isNuiKit(Object.create({ utils: {}, Icon: () => null })));
    for (const word of PROTOTYPE_WORDS) {
      assertFalse(isNuiKit(JSON.parse(`{"${word}": {"utils": {}}}`)), word);
    }
  });
});

Deno.test("theme: hostile: a name that is no token, or a loop, is refused by name", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => Reflect.apply(color, undefined, [word, "light"]), ThemeError, "no color");
    }
    for (const value of VALUE_EDGES) {
      assertThrows(() => Reflect.apply(color, undefined, [value, "dark"]), ThemeError);
    }
    assertEquals(color("card-foreground", "dark"), "#f4f4f1");
  });
});

Deno.test("density: every type style is declared, a missing tracking as normal", () => {
  const css = densityCss();
  assert(css.startsWith(":root {\n") && css.endsWith("\n}"));
  assertFalse(css.includes("undefined"));
  assertFalse(css.includes("NaN"));
  assert(/--[a-z0-9-]+-tracking: (normal|-?[0-9.]+(px|em));/.test(css));
});
