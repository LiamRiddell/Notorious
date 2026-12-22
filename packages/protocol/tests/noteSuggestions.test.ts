/**
 * @module
 * The words a note's editor is offered, as they travel (ADR-0161, `noteSuggestions.ts`): what
 * the page asks and what it is answered. Boundary: the line and caret limits, no words, the most
 * words. Hostile: prototype words, inherited fields, a word that is not one printable line.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_SUGGEST_LINE,
  MAX_SUGGESTIONS,
  NO_SUGGESTIONS,
  NOTE_SUGGESTIONS,
  printableLine,
  SUGGEST_REQUEST,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * Whether `value` reads as an answer.
 */
function answers(value: unknown): boolean {
  return check(NOTE_SUGGESTIONS, value).ok;
}

Deno.test("note suggestions: a question names the board, the note, the line and the caret", () => {
  const asked = { board: BOARD, note: "n1", line: 3, text: "5 kilo", at: 6 };
  assertEquals(check(SUGGEST_REQUEST, asked).ok, true);
  // Boundary: the longest line and a caret at its end; the first line and an empty one.
  const longest = { ...asked, text: "x".repeat(MAX_SUGGEST_LINE), at: MAX_SUGGEST_LINE };
  assertEquals(check(SUGGEST_REQUEST, longest).ok, true);
  assertEquals(check(SUGGEST_REQUEST, { ...asked, line: 0, text: "", at: 0 }).ok, true);
  for (
    const wrong of [
      { ...asked, text: "x".repeat(MAX_SUGGEST_LINE + 1) },
      { ...asked, at: MAX_SUGGEST_LINE + 1 },
      { ...asked, at: -1 },
      { ...asked, line: 0.5 },
      { ...asked, note: "" },
      { ...asked, note: "../n1" },
      { ...asked, board: BOARD.toLowerCase() },
      { ...asked, extra: 1 },
    ]
  ) assertEquals(check(SUGGEST_REQUEST, wrong).ok, false, JSON.stringify(wrong).slice(0, 80));
});

Deno.test("note suggestions: an answer is where the word starts and up to fifty words", () => {
  assert(answers({ from: 2, words: [{ label: "kilobar", kind: "unit", detail: "pressure" }] }));
  assert(answers({ from: 0, words: [{ label: "flights", kind: "name" }] }));
  assert(answers(NO_SUGGESTIONS));
  const most = Array.from({ length: MAX_SUGGESTIONS }, () => ({ label: "x", kind: "unit" }));
  assert(answers({ from: 0, words: most }));
  assert(!answers({ from: 0, words: [...most, { label: "x", kind: "unit" }] }));
  assert(!answers({ from: 0, words: [{ label: "x", kind: "spell" }] }));
  assert(!answers({ from: 0, words: [{ label: "x".repeat(65), kind: "unit" }] }));
  assert(!answers({ from: -1, words: [] }));
});

Deno.test("note suggestions: hostile: a word is one printable line, nothing hidden in it", () => {
  for (const label of ["a\nb", "\t", "a​b", "‮evil", "﻿bom", "\u0000", "a­b"]) {
    assert(!answers({ from: 0, words: [{ label, kind: "unit" }] }), JSON.stringify(label));
  }
  // Letters of any script, signs and markup-shaped text are words, read as text.
  for (const label of ["café", "°C", "µm", "<b>", "аcos"]) {
    assert(answers({ from: 0, words: [{ label, kind: "unit" }] }), label);
  }
});

Deno.test("note suggestions: a printable line, character by character", () => {
  assertEquals(printableLine("kilobyte"), true);
  assertEquals(printableLine("°C"), true);
  assertEquals(printableLine(""), true, "boundary: no characters hide nothing");
  const hiddenCharacters = [
    "\u0085",
    "\u009F",
    "\u00AD",
    "\u2060",
    "\u2064",
    "\u2066",
    "\uD800",
    "\u061C",
    "\u180E",
    "\uFFF9",
    "\u{E0041}",
  ];
  for (const hidden of hiddenCharacters) {
    assertEquals(printableLine(`a${hidden}`), false, JSON.stringify(hidden));
  }
  assertEquals(printableLine("\u2065"), true, "the one unassigned place between them");
});

Deno.test("note suggestions: hostile: prototype words are words, inherited fields are not", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assert(answers({ from: 0, words: [{ label: word, kind: "name" }] }), word);
      assertEquals(
        check(SUGGEST_REQUEST, { board: BOARD, note: word, line: 0, text: "", at: 0 }).ok,
        /^[A-Za-z0-9_-]+$/.test(word),
        word,
      );
    }
    assert(!answers(Object.create({ from: 0, words: [] })));
    assert(!answers(JSON.parse('{"from":0,"words":[],"__proto__":{"x":1}}')));
  });
});
