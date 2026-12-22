/**
 * @module
 * Which pasted text reads as an outline Paste as mind map can offer (#1833, outlineText.ts): a
 * nested list of one root with branches under it, every non-blank line a list item, within the
 * limits; prose, a flat list, a second root, a skipped level, a heading with a list and text past
 * the limits are none, and no input throws.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_NODES,
  MAX_OUTLINE_TEXT,
  parseOutline,
  pastedOutline,
} from "../module.ts";

const NL = String.fromCharCode(10);

/**
 * Lines joined as pasted text.
 */
function lines(...rows: string[]): string {
  return rows.join(NL);
}

Deno.test("pasted outline: a list of one root with branches counts its items", () => {
  assertEquals(pastedOutline(lines("- Topic", "  - A", "  - B")), 3);
  assertEquals(pastedOutline(lines("* Topic", "    * A", "        * A1")), 3);
  assertEquals(pastedOutline(lines("1. Topic", "   2. A")), 2);
  assertEquals(pastedOutline(lines("- Topic", "", "  - A", "")), 2, "blank lines are skipped");
  // Windows and old Mac line ends, and tabs worth four spaces.
  assertEquals(pastedOutline(["- Topic", "\t- A"].join("\r\n")), 2);
  assertEquals(pastedOutline(["- Topic", "  - A"].join("\r")), 2);
});

Deno.test("pasted outline: an uneven indent still nests under the nearest shallower item", () => {
  assertEquals(pastedOutline(lines("- Topic", "    - A", "  - B")), 3);
});

Deno.test("pasted outline: the words are kept exactly in the outline the paste is read as", () => {
  const text = lines("- \u{1F680} Launch", "  - \u05E9\u05DC\u05D5\u05DD", "  - caf\u00E9");
  assertEquals(pastedOutline(text), 3);
  assertEquals(parseOutline(text).map((item) => item.text), [
    "\u{1F680} Launch",
    "\u05E9\u05DC\u05D5\u05DD",
    "caf\u00E9",
  ]);
});

Deno.test("pasted outline: prose, a flat list, a second root and a heading with a list are none", () => {
  const none = [
    "",
    "Just a sentence.",
    lines("Timeline", "  we ship on Friday"),
    lines("- one"),
    lines("- one", "- two", "- three"),
    lines("- Topic", "  - A", "- Another root"),
    lines("# Topic", "- A", "  - B"),
    lines("- Topic", "  - A", "  plain words under the list"),
  ];
  for (const text of none) assertEquals(pastedOutline(text), 0, JSON.stringify(text));
});

Deno.test("pasted outline: the limits are none, never a throw", () => {
  const deep = Array.from({ length: MAX_OUTLINE_DEPTH + 1 }, (_, at) => `${"  ".repeat(at)}- item`);
  assertEquals(pastedOutline(deep.join(NL)), 0, "one level past the depth");
  const atDepth = deep.slice(0, MAX_OUTLINE_DEPTH);
  assertEquals(pastedOutline(atDepth.join(NL)), MAX_OUTLINE_DEPTH);
  const wide = ["- Topic", ...Array.from({ length: MAX_OUTLINE_NODES }, () => "  - leaf")];
  assertEquals(pastedOutline(wide.join(NL)), 0, "2,001 items");
  assertEquals(pastedOutline(wide.slice(0, MAX_OUTLINE_NODES).join(NL)), MAX_OUTLINE_NODES);
  assertEquals(
    pastedOutline(`- Topic${NL}  - ${"x".repeat(MAX_OUTLINE_TEXT)}`),
    0,
    "text too long",
  );
  assertEquals(pastedOutline(`- Topic${NL}  - ${"x".repeat(501)}`), 0, "an item too long");
  const lineCount = ["- Topic", ...Array.from({ length: 6_000 }, () => "")];
  assertEquals(pastedOutline(lineCount.join(NL)), 0, "more lines than a list is read for");
});

Deno.test("hostile: prototype names, script-shaped text and odd input are none or plain words", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(pastedOutline(lines(`- ${word}`, `  - ${word}`)), 2, word);
    assertEquals(pastedOutline(word), 0, word);
  }
  for (const edge of TEXT_EDGES) assertEquals(pastedOutline(edge), 0, edge.slice(0, 20));
  // Script-shaped words are words: they count as items and are never run.
  assertEquals(pastedOutline(lines("- <script>alert(1)</script>", "  - ${constructor}")), 2);
  const notText: unknown[] = [null, undefined, 5, {}, [], Symbol("x")];
  for (const value of notText) assertEquals(pastedOutline(value), 0);
});

Deno.test("hostile: a million lines and a million characters are none, and are read in no time", () => {
  const started = performance.now();
  const million = Array.from({ length: 1_000_000 }, () => "- x").join(NL);
  assertEquals(pastedOutline(million), 0, "a million items");
  assertEquals(pastedOutline("- a" + NL.repeat(1_000_000)), 0, "a million blank lines");
  assertEquals(pastedOutline("  ".repeat(1_000_000) + "- x"), 0, "a million columns of indent");
  assertEquals(
    pastedOutline("- a" + NL + "  ".repeat(100_000) + "- b"),
    0,
    "indent past the text limit",
  );
  assertFasterThan(performance.now() - started, 2_000, "refused without reading it all");
});

Deno.test("hostile: look-alike and direction control characters are words, kept exactly", () => {
  const words = ["\u0430dmin", "\u202Eevil", "a\u200Bb", "\uFF0D not a marker", "li\u2028ne"];
  const text = ["- Topic", ...words.map((word) => `  - ${word}`)].join(NL);
  // A full width dash is no marker, so it stays in the words.
  assertEquals(pastedOutline(text), words.length + 1);
  assertEquals(parseOutline(text).slice(1).map((item) => item.text), words);
});
