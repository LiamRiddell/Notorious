import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  MAX_INDEXED_TEXT,
  MAX_QUERY_LENGTH,
  MAX_QUERY_WORDS,
  MAX_WORD_LENGTH,
  normalizeWord,
  splitQuery,
  splitWords,
} from "../module.ts";

Deno.test("words: text splits into lower case words with accents folded", () => {
  assertEquals(splitWords("We need the Café budget by FRIDAY"), [
    "we",
    "need",
    "the",
    "cafe",
    "budget",
    "by",
    "friday",
  ]);
  assertEquals(splitWords("naïve résumé Ελληνικά ёлка"), ["naive", "resume", "ελληνικα", "елка"]);
  // A number keeps its separators, so `1,500` finds the line that produced it.
  assertEquals(splitWords("Pay 1,500 by 3.5% now"), ["pay", "1,500", "by", "3.5", "now"]);
  // Full-width letters are the same word (NFKC), and İ folds to a plain i.
  assertEquals(splitWords("ＢＵＤＧＥＴ İstanbul"), ["budget", "istanbul"]);
});

Deno.test("words: languages without spaces split into words, and their marks stay", () => {
  assertEquals(splitWords("東京都に住む"), ["東京", "都", "に", "住む"]);
  assertEquals(splitWords("สวัสดีครับ"), ["สวัสดี", "ครับ"]);
  // A Devanagari vowel sign is part of the letter, not an accent: it stays.
  assertEquals(normalizeWord("हिंदी"), "हिंदी".normalize("NFC"));
  assertEquals(splitWords("١٢٣ ٤٥"), ["١٢٣", "٤٥"]);
});

Deno.test("words: punctuation, markup and whitespace are not words", () => {
  assertEquals(splitWords(""), []);
  assertEquals(splitWords("   \t\r\n  "), []);
  assertEquals(splitWords("... !!! ---"), []);
  assertEquals(splitWords("<script>alert(1)</script>"), ["script", "alert", "1", "script"]);
  assertEquals(splitWords("line one\r\nline two\n"), ["line", "one", "line", "two"]);
});

Deno.test("hostile: invisible characters are dropped, so a word cannot hide behind one", () => {
  // Zero-width space, zero-width joiner, a direction override, the byte order mark.
  assertEquals(splitWords("bud​get"), ["budget"]);
  assertEquals(splitWords("bud‍get"), ["budget"]);
  assertEquals(splitWords("bud‮get"), ["budget"]);
  assertEquals(splitWords("﻿budget"), ["budget"]);
  // A look-alike from another script is another word: Cyrillic а is not Latin a.
  assert(splitWords("budget")[0] !== splitWords("budgеt")[0]);
});

Deno.test("words: a long word is cut, never splitting a surrogate pair", () => {
  const long = "a".repeat(500);
  assertEquals(splitWords(long), ["a".repeat(MAX_WORD_LENGTH)]);
  const emoji = String.fromCodePoint(0x1f600);
  const astral = `${"a".repeat(MAX_WORD_LENGTH - 1)}é${emoji}`;
  const cut = normalizeWord(`${"é".repeat(MAX_WORD_LENGTH - 1)}${String.fromCodePoint(0x10400)}`);
  assert(cut.length <= MAX_WORD_LENGTH);
  assert(!/[\ud800-\udbff]$/.test(cut), "no half of a pair at the end");
  assert(normalizeWord(astral).length <= MAX_WORD_LENGTH);
});

Deno.test("hostile: text past the indexed limit is not read, and a huge text is bounded", () => {
  const text = `${"x ".repeat(MAX_INDEXED_TEXT / 2)}needle`;
  assertEquals(splitWords(text).includes("needle"), false);
  assertEquals(splitWords(text).length, MAX_INDEXED_TEXT / 2);
});

Deno.test("words: every text edge splits without throwing, into words of bounded length", () => {
  for (const text of TEXT_EDGES) {
    for (const word of splitWords(text)) {
      assert(word.length > 0 && word.length <= MAX_WORD_LENGTH, JSON.stringify(text));
    }
  }
  // An inherited property's name is only a word.
  for (const word of PROTOTYPE_WORDS) {
    for (const each of splitWords(word)) assertEquals(typeof each, "string");
  }
});

Deno.test("query: the last word is being typed unless a space or punctuation ends it", () => {
  assertEquals(splitQuery("roadmap rev"), { words: ["roadmap", "rev"], typing: true });
  assertEquals(splitQuery("roadmap review "), { words: ["roadmap", "review"], typing: false });
  assertEquals(splitQuery("budget."), { words: ["budget"], typing: false });
  assertEquals(splitQuery(""), { words: [], typing: false });
  assertEquals(splitQuery("   "), { words: [], typing: false });
  // Repeats are dropped: a word typed twice is still one word to match.
  assertEquals(splitQuery("plan plan Plan").words, ["plan"]);
});

Deno.test("hostile: a query is cut to its length and word limits, regex characters are text", () => {
  const long = "word ".repeat(10_000);
  assert(splitQuery(long).words.length <= MAX_QUERY_WORDS);
  const many = Array.from({ length: 100 }, (_, at) => `w${at}`).join(" ");
  assertEquals(splitQuery(many).words.length, MAX_QUERY_WORDS);
  assertEquals(splitQuery(`${"a".repeat(MAX_QUERY_LENGTH)}needle`).words, [
    "a".repeat(MAX_WORD_LENGTH),
  ]);
  assertEquals(splitQuery(".* (a+)+ [x] \\d").words, ["a", "x", "d"]);
  assertEquals(splitQuery("__proto__").words, ["__proto__"]);
});
