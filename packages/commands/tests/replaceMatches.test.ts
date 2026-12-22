/**
 * @module
 * Where the words to replace sit in a text (#1252): a literal, letter for letter match with match
 * case and whole word. Ordinary texts, the edges of a text, whole words beside symbols and
 * underscores, emoji that must never be cut, case folding that must keep every position true,
 * look-alike letters that must not match, and hostile words (patterns, replacement tokens and
 * prototype names) that must mean themselves.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  foldCase,
  type MatchOptions,
  occurrences,
  replaced,
  wordsToFind,
} from "../src/replaceMatches.ts";

const LOOSE: MatchOptions = { matchCase: false, wholeWord: false };
const CASE: MatchOptions = { matchCase: true, wholeWord: false };
const WORD: MatchOptions = { matchCase: false, wholeWord: true };
const BOTH: MatchOptions = { matchCase: true, wholeWord: true };

/**
 * The spans of `words` in `text` under `options`, as [at, length] pairs.
 */
function spans(text: string, words: string, options: MatchOptions): [number, number][] {
  return occurrences(text, wordsToFind(words, options.matchCase), options).map((
    span,
  ) => [span.at, span.length]);
}

Deno.test("replace matches: every occurrence is found left to right and none overlaps", () => {
  assertEquals(spans("cat cat concat", "cat", LOOSE), [[0, 3], [4, 3], [11, 3]]);
  assertEquals(spans("aaaa", "aa", LOOSE), [[0, 2], [2, 2]]);
  assertEquals(spans("aaa", "aa", LOOSE), [[0, 2]]);
  assertEquals(spans("none here", "cat", LOOSE), []);
  assertEquals(spans("", "cat", LOOSE), []);
  assertEquals(spans("cat", "", LOOSE), []);
});

Deno.test("replace matches: without match case either case matches, with it only the same case", () => {
  assertEquals(spans("Cat CAT cat", "cat", LOOSE), [[0, 3], [4, 3], [8, 3]]);
  assertEquals(spans("Cat CAT cat", "cat", CASE), [[8, 3]]);
  assertEquals(spans("Cat CAT cat", "CAT", CASE), [[4, 3]]);
});

Deno.test("replace matches: whole word keeps a match from touching letters, digits and underscores", () => {
  assertEquals(spans("cat concat cats cat_1 cat.", "cat", WORD), [[0, 3], [22, 3]]);
  assertEquals(spans("a cat, the cat", "cat", WORD), [[2, 3], [11, 3]]);
  assertEquals(spans("été", "t", WORD), [], "a letter with an accent is a letter");
  assertEquals(spans("日本語の本", "本", WORD), [], "letters of any script are word characters");
  assertEquals(spans("(cat)", "cat", WORD), [[1, 3]]);
  assertEquals(spans("Cat cat", "cat", BOTH), [[4, 3]]);
});

Deno.test("replace matches: whole word asks nothing of a side where the words end in a symbol", () => {
  assertEquals(spans("C++ and C+++", "C++", WORD), [[0, 3], [8, 3]]);
  assertEquals(spans("x.y", ".", WORD), [[1, 1]]);
  assertEquals(spans("a b", " ", WORD), [[1, 1]]);
});

Deno.test("replace matches: a match never cuts an emoji or any pair of code units in half", () => {
  const face = String.fromCodePoint(0x1f600);
  const text = `a${face}b${face}`;
  assertEquals(spans(text, face, LOOSE), [[1, 2], [4, 2]]);
  // A single high surrogate is not well formed, so it reads as the replacement character.
  assertEquals(spans(text, face.slice(0, 1), LOOSE), []);
  assertEquals(spans(`${face}`, "\uD83D", LOOSE), []);
  assertEquals(spans(`${face}x`, "x", WORD), [[2, 1]]);
});

Deno.test("replace matches: folding keeps every position true, even for letters whose lower case is longer", () => {
  // A capital I with a dot lowercases to two code units; the text must not shift.
  const dotted = "İ";
  assertEquals(foldCase(dotted).length, dotted.length);
  assertEquals(foldCase(`${dotted}stanbul`).length, `${dotted}stanbul`.length);
  assertEquals(spans(`${dotted}x cat`, "cat", LOOSE), [[3, 3]]);
  assertEquals(foldCase("Straße ÄÖÜ"), "straße äöü");
});

Deno.test("replace matches: accents and look-alike letters are never folded", () => {
  assertEquals(spans("café", "cafe", LOOSE), []);
  assertEquals(spans("cafe", "café", LOOSE), []);
  // A Cyrillic a (U+0430) looks like a Latin one but is another letter.
  assertEquals(spans("pаypal", "paypal", LOOSE), []);
  assertEquals(spans("paypal", "pаypal", LOOSE), []);
  // The full-width and the plain letter are different too, and so are a zero-width space and none.
  assertEquals(spans("ＡBC", "abc", LOOSE), []);
  assertEquals(spans("a\u200Bbc", "abc", LOOSE), []);
});

Deno.test("replace matches: words that hold a hidden character find exactly that, so a board can be cleaned", () => {
  assertEquals(spans("a\u200Bb\u200Bc", "\u200B", LOOSE), [[1, 1], [3, 1]]);
  assertEquals(spans("a\u202Eb", "\u202E", LOOSE), [[1, 1]]);
});

Deno.test("replace matches: patterns, replacement tokens and prototype names are plain text", async () => {
  assertEquals(spans("a.b a*b", ".", LOOSE), [[1, 1]]);
  assertEquals(spans("a.b axb", "a.b", LOOSE), [[0, 3]]);
  assertEquals(spans("1+1=2 (a|b) [x] ^$ \\d", "(a|b)", LOOSE), [[6, 5]]);
  assertEquals(spans("x \\d y", "\\d", LOOSE), [[2, 2]]);
  assertEquals(spans("cost $& and $1", "$&", LOOSE), [[5, 2]]);
  const text = replaced("cost $& and $1", [{ at: 5, length: 2 }], "$1 $& $`");
  assertEquals(text, "cost $1 $& $` and $1");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(spans(`a ${word} b`, word, WORD), [[2, word.length]], word);
      assertEquals(spans(word, word, BOTH), [[0, word.length]], word);
    }
  });
});

Deno.test("replace matches: hostile and extreme texts are scanned without a crash or a wrong answer", () => {
  for (const text of TEXT_EDGES) {
    for (const options of [LOOSE, CASE, WORD, BOTH]) {
      for (
        const found of occurrences(text, wordsToFind(text.slice(0, 3), options.matchCase), options)
      ) {
        assertEquals(found.at >= 0 && found.at + found.length <= text.length, true);
      }
    }
  }
  const long = "ab".repeat(50_000);
  assertEquals(occurrences(long, "ab", LOOSE).length, 50_000);
  assertEquals(occurrences(long, "ab", LOOSE, 3).length, 3, "the limit stops the scan");
  assertEquals(occurrences("a".repeat(100_000), "a".repeat(99_999), LOOSE).length, 1);
});

Deno.test("replace matches: replaced swaps each span and leaves the rest", () => {
  assertEquals(
    replaced("one two one", [{ at: 0, length: 3 }, { at: 8, length: 3 }], "1"),
    "1 two 1",
  );
  assertEquals(replaced("one", [{ at: 0, length: 3 }], ""), "");
  assertEquals(replaced("one", [], "x"), "one");
  assertEquals(replaced("aaa", [{ at: 0, length: 1 }, { at: 1, length: 1 }], "bb"), "bbbba");
});
