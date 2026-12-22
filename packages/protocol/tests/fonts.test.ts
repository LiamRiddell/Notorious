import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  CJK_FALLBACK_STACK,
  DEFAULT_FONT_FAMILY,
  FONT_CATALOG,
  FONT_FAMILIES,
  FONT_GROUPS,
  fontEntry,
  fontsByGroup,
  fontStack,
  HANDWRITTEN_FONT_FAMILY,
  isFontFamily,
  SCRIPT_FALLBACK_STACK,
  STYLE_PATCH,
} from "../module.ts";
import { check } from "@notorious/validation";

Deno.test("fonts: the list holds the three ids older boards use, first of their kind, and about fifteen in all", () => {
  for (const id of ["sans", "serif", "mono"]) assert(FONT_FAMILIES.some((font) => font === id), id);
  assertEquals(FONT_FAMILIES.length, 14);
  assertEquals(new Set(FONT_FAMILIES).size, FONT_FAMILIES.length, "no id twice");
  assertEquals(DEFAULT_FONT_FAMILY, "noto-sans", "text that names no face takes the canvas face");
  assert(isFontFamily(HANDWRITTEN_FONT_FAMILY));
  assertEquals(FONT_CATALOG[HANDWRITTEN_FONT_FAMILY].group, "handwritten");
});

Deno.test("fonts: every id has a named entry in a known group, and every group of the picker has a face", () => {
  for (const id of FONT_FAMILIES) {
    const font = FONT_CATALOG[id];
    assertEquals(font.id, id);
    assert(FONT_GROUPS.includes(font.group), id);
    assert(/^[A-Za-z ]{3,32}$/.test(font.family), `${id}'s family is safe to write in a rule`);
    assertEquals(font.label, font.family, "a face is named as it is drawn");
  }
  assertEquals(fontsByGroup().map((section) => section.group), [...FONT_GROUPS]);
  assertEquals(fontsByGroup().flatMap((section) => section.fonts).length, FONT_FAMILIES.length);
});

Deno.test("fonts: only a listed id is a font; prototype names, look-alikes and oversized text are none", async () => {
  assert(isFontFamily("caveat"));
  await expectPrototypeUntouched(() => {
    for (
      const word of [
        ...PROTOTYPE_WORDS,
        "Sans",
        " sans",
        "sans ",
        "ѕans",
        "sans​",
        "",
        "x".repeat(100_000),
      ]
    ) {
      assertFalse(isFontFamily(word), word.slice(0, 20));
      assertEquals(fontEntry(word).id, DEFAULT_FONT_FAMILY, "an unknown id reads as the default");
    }
    for (const other of [null, undefined, 3, {}, [], ["sans"]]) assertFalse(isFontFamily(other));
  });
});

Deno.test("fonts: a stack names the family quoted, then the generic family it falls back to", () => {
  assertEquals(
    fontStack("caveat"),
    `"Caveat", "Noto Sans", ${SCRIPT_FALLBACK_STACK}, ${CJK_FALLBACK_STACK}, cursive`,
  );
  assertEquals(
    fontStack("noto-sans"),
    `"Noto Sans", ${SCRIPT_FALLBACK_STACK}, ${CJK_FALLBACK_STACK}, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`,
  );
  assert(
    fontStack("sans").startsWith('"Bricolage Grotesque", "Noto Sans", '),
    "sans keeps Bricolage",
  );
  assert(
    fontStack("mono").startsWith('"DM Mono", "Noto Sans Mono", "Noto Sans", '),
    "mono keeps DM Mono",
  );
  assert(fontStack("serif").startsWith('"Noto Serif"'));
  assert(fontStack("mono").endsWith("monospace"));
  assertEquals(fontStack("nonsense"), fontStack(DEFAULT_FONT_FAMILY));
  for (const id of FONT_FAMILIES) assertFalse(/[;{}<>\\]/.test(fontStack(id)), id);
});

Deno.test("fonts: the style patch takes a listed id or null and refuses the rest by name", () => {
  for (const id of FONT_FAMILIES) assert(check(STYLE_PATCH, { fontFamily: id }).ok, id);
  assert(check(STYLE_PATCH, { fontFamily: null }).ok, "null resets it");
  for (const word of [...PROTOTYPE_WORDS, "Caveat", "comic-sans", "", 7]) {
    assertFalse(check(STYLE_PATCH, { fontFamily: word }).ok, String(word));
  }
});
