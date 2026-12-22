import { STICKY } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { FONT_FAMILIES, fontStack } from "@notorious/model/blocks";
import { NOTE_PROSE_FONT_TOKEN } from "@notorious/ui";
import { cardFont, cardStyle } from "../src/blocks/shared/cardStyle.ts";
import {
  foldFontText,
  fontOfRow,
  fontRows,
  fontRowValue,
  matchingFonts,
  MAX_FONT_QUERY,
} from "../src/fontPicker.ts";

Deno.test("font picker: an empty search lists every typeface in list order", () => {
  assertEquals(matchingFonts("").map((font) => font.id), [...FONT_FAMILIES]);
  assertEquals(matchingFonts("   ").length, FONT_FAMILIES.length, "spaces only is no search");
});

Deno.test("font picker: a search reads names and groups, ignoring case, accents and spacing", () => {
  assertEquals(matchingFonts("CAVE").map((font) => font.id), ["caveat"]);
  assertEquals(matchingFonts("jet brains").map((font) => font.id), ["jetbrains-mono"]);
  assertEquals(matchingFonts("Nüñito").map((font) => font.id), ["nunito"]);
  assertEquals(matchingFonts("handwritten").map((font) => font.id), ["caveat", "neucha"]);
  assertEquals(matchingFonts("serif").map((font) => font.id), [
    "serif",
    "lora",
    "playfair-display",
  ]);
  assertEquals(matchingFonts("zzz"), []);
});

Deno.test("font picker: a long or hostile search narrows to nothing and costs nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "\0", "(?:a+)+$"]) {
      assertEquals(matchingFonts(word).length, 0, word);
    }
  });
  const started = performance.now();
  assertEquals(matchingFonts("a".repeat(5_000_000)).length, 0);
  assertFasterThan(performance.now() - started, 50, "a pasted page is cut before it is read");
  // Only the first characters count: a query that starts as a name and runs on is that name's.
  assertEquals(foldFontText("x".repeat(MAX_FONT_QUERY * 8)).length <= MAX_FONT_QUERY * 4, true);
});

Deno.test("font picker: rows draw each name in its own face, check the one in use and say when none match", () => {
  const rows = fontRows("", "caveat");
  assertEquals(rows.length, FONT_FAMILIES.length);
  for (const row of rows) {
    assertEquals(row.type, "radio");
    const font = fontOfRow(row.value ?? "");
    assert(font !== null);
    assertEquals(row.style?.fontFamily, fontStack(font.id));
    // At text-body, 15 on 24, every row the same height (#1877).
    assertEquals([row.style?.fontSize, row.style?.lineHeight], [
      "var(--text-body-size)",
      "var(--text-body-line)",
    ]);
    assertEquals(row.checked, font.id === "caveat");
  }
  assertEquals(fontRows("", undefined).some((row) => row.checked === true), false, "mixed: none");
  assertEquals(fontRows("zzz", "sans"), [{ label: "No font matches", disabled: true }]);
});

Deno.test("font picker: a row's value names a listed typeface and nothing else", () => {
  for (const font of matchingFonts("")) assertEquals(fontOfRow(fontRowValue(font))?.id, font.id);
  for (
    const hostile of [
      ...PROTOTYPE_WORDS,
      "",
      "fontFamily:",
      "fontFamily:__proto__",
      "fontSize:14",
      "fontFamily:Caveat",
    ]
  ) {
    assertEquals(fontOfRow(hostile), null, hostile);
  }
});

Deno.test("card style: sans and mono keep Bricolage Grotesque and DM Mono on the board, a listed face its stack, the rest the canvas face", () => {
  assertEquals(cardFont("sans"), fontStack("sans"));
  assertEquals(cardFont("mono"), fontStack("mono"));
  assertEquals(cardFont("caveat"), fontStack("caveat"));
  assert(cardFont("serif").startsWith('"Noto Serif"'));
  for (const name of [...PROTOTYPE_WORDS, "", "Caveat", "comic-sans"]) {
    assertEquals(cardFont(name), "var(--font-canvas)", name);
  }
  const named = cardStyle(STICKY, { fontFamily: "sans" });
  assertEquals(named.fontFamily, fontStack("sans"));
  assertEquals(Reflect.get(named, "--font-sans"), fontStack("sans"), "its kit parts keep the face");
  assertEquals(Reflect.get(named, "--font-mono"), fontStack("mono"));
  assertEquals(cardStyle(STICKY, { fontFamily: "caveat" }).fontFamily, fontStack("caveat"));
  assertEquals(cardStyle(STICKY, { fontFamily: "from-the-future" }).fontFamily, undefined);
  assertEquals(cardStyle(STICKY, {}).fontFamily, undefined, "no face: the board's canvas face");
});

Deno.test("card style: a named face reaches a note's prose through its own token, a missing or unknown one sets none (#2885)", () => {
  for (const family of FONT_FAMILIES) {
    const style = cardStyle(STICKY, { fontFamily: family });
    assertEquals(Reflect.get(style, NOTE_PROSE_FONT_TOKEN), fontStack(family), family);
    // The kit's own parts keep the face they were drawn with, whatever the prose takes.
    assertEquals(Reflect.get(style, "--font-sans"), fontStack("sans"), family);
  }
  assertEquals(Reflect.get(cardStyle(STICKY, {}), NOTE_PROSE_FONT_TOKEN), undefined);
  for (const name of [...PROTOTYPE_WORDS, "", "Caveat"]) {
    const style = cardStyle(STICKY, { fontFamily: name });
    assertEquals(Reflect.get(style, NOTE_PROSE_FONT_TOKEN), undefined, name);
  }
});
