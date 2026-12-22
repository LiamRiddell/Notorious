/**
 * @module
 * Characters that draw nothing, shown in an editor (#204, ADR-0121): every zero-width, direction
 * and control character the issue names is matched for a marker, a tab and a line feed are not,
 * and a joiner that is part of how its text is written (an emoji sequence, Persian, Hindi) is
 * left alone while one between Latin letters, the look-alike trick, is shown.
 */
import { assertEquals } from "@std/assert";
import { HIDDEN_CHARACTERS, hiddenCharacterLabel } from "../src/editing/hiddenCharacters.ts";

/**
 * The positions in `text` an editor draws a marker at.
 */
function markedIn(text: string): number[] {
  return [...text.matchAll(new RegExp(HIDDEN_CHARACTERS.source, "gu"))].map((match) => match.index);
}

Deno.test("hidden characters: every zero-width, direction and control character is marked", () => {
  const named = [
    ...Array.from({ length: 0x200F - 0x200B + 1 }, (_, index) => 0x200B + index),
    ...Array.from({ length: 0x202E - 0x202A + 1 }, (_, index) => 0x202A + index),
    ...Array.from({ length: 0x2069 - 0x2066 + 1 }, (_, index) => 0x2066 + index),
    0x0000,
    0x0007,
    0x001B,
    0x007F,
    0x0085,
    0x00AD,
    0x061C,
    0x2060,
    0xFEFF,
  ];
  for (const code of named) {
    const text = `a${String.fromCharCode(code)}b`;
    assertEquals(markedIn(text), [1], code.toString(16));
  }
});

Deno.test("hidden characters: tabs, line feeds and ordinary text are not marked", () => {
  assertEquals(markedIn("a\tb\nc d\u00E9\u0430\u4E2D\u{1F600}"), []);
});

Deno.test("hidden characters: joiners that write their text are left, look-alike ones shown", () => {
  // A family emoji, a rainbow flag and a skin-toned profession are joined emoji.
  assertEquals(markedIn("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"), []);
  assertEquals(markedIn("\u{1F3F3}\uFE0F\u200D\u{1F308}"), []);
  assertEquals(markedIn("\u{1F469}\u{1F3FD}\u200D\u{1F4BB}"), []);
  // Persian and Hindi use the non-joiner and the joiner between their letters.
  assertEquals(markedIn("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645"), []);
  assertEquals(markedIn("\u0915\u094D\u200D\u0937"), []);
  // Between Latin letters, at a word's edge or after an emoji with nothing after, they show.
  assertEquals(markedIn("pay\u200Cpal"), [3]);
  assertEquals(markedIn("pay\u200Dpal"), [3]);
  assertEquals(markedIn("\u200Cstart"), [0]);
  assertEquals(markedIn("\u{1F600}\u200D"), [2]);
  assertEquals(markedIn("\u0645\u200Ca"), [1]);
});

Deno.test("hidden characters: each marker is named with its code point", () => {
  assertEquals(hiddenCharacterLabel(0x202E), "Hidden character: right-to-left override (U+202E)");
  assertEquals(hiddenCharacterLabel(0x200B), "Hidden character: zero width space (U+200B)");
  assertEquals(hiddenCharacterLabel(0x0007), "Hidden character: control character (U+0007)");
  assertEquals(hiddenCharacterLabel(0xFFF9), "Hidden character: invisible character (U+FFF9)");
});
