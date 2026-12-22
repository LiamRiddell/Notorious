/**
 * @module
 * The sorted-list helpers, checked against a plain scan: ordinary lists, repeats, the ends, empty
 * and huge lists, every edge number, and words with prototype names and look-alike letters.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { lowerBoundOfNumbers, lowerBoundOfWords } from "../module.ts";

/**
 * The answer by scanning: the first index whose value is not below the target.
 */
function scanned<Value>(values: ArrayLike<Value>, target: Value, from = 0): number {
  let index = from;
  while (index < values.length && (values[index] ?? target) < target) index++;
  return index;
}

Deno.test("lowerBoundOfNumbers: before any equal value, between the others, past the end", () => {
  const values = Float64Array.from([1, 3, 3, 3, 7]);
  assertEquals(lowerBoundOfNumbers(values, 3), 1);
  assertEquals(lowerBoundOfNumbers(values, 2), 1);
  assertEquals(lowerBoundOfNumbers(values, 4), 4);
  assertEquals(lowerBoundOfNumbers(values, 0), 0);
  assertEquals(lowerBoundOfNumbers(values, 99), 5);
  assertEquals(lowerBoundOfNumbers(new Float64Array(), 1), 0);
});

Deno.test("lowerBoundOfNumbers: every edge number agrees with a scan over a sorted list", () => {
  const values = Float64Array.from(NUMERIC_EDGES.filter((value) => !Number.isNaN(value)))
    .sort();
  for (const target of NUMERIC_EDGES) {
    assertEquals(lowerBoundOfNumbers(values, target), scanned(values, target), String(target));
  }
  // Negative zero and zero are equal, so either is placed before both.
  assertEquals(lowerBoundOfNumbers(Float64Array.from([-0, 0, 1]), 0), 0);
  assertEquals(lowerBoundOfNumbers(values, Number.NaN), 0);
});

Deno.test("lowerBoundOfNumbers: a million values, searched at random, agree with a scan", () => {
  const values = Float64Array.from(
    { length: 1_000_000 },
    (_unused, index) => Math.floor(index / 3),
  );
  for (const target of [-1, 0, 1, 1234.5, 333_333, 333_334, 1e9]) {
    const expected = target > 333_333 ? values.length : Math.max(0, Math.ceil(target) * 3);
    assertEquals(lowerBoundOfNumbers(values, target), expected, String(target));
  }
});

Deno.test("lowerBoundOfWords: words in code unit order, from a start", () => {
  const words = ["apple", "banana", "banana", "cherry"];
  assertEquals(lowerBoundOfWords(words, "banana"), 1);
  assertEquals(lowerBoundOfWords(words, "b"), 1);
  assertEquals(lowerBoundOfWords(words, "zebra"), 4);
  assertEquals(lowerBoundOfWords(words, ""), 0);
  assertEquals(lowerBoundOfWords(words, "banana", 2), 2);
  assertEquals(lowerBoundOfWords([], "a"), 0);
});

Deno.test("lowerBoundOfWords: a start out of range is held to the list", () => {
  const words = ["a", "b", "c"];
  assertEquals(lowerBoundOfWords(words, "a", -5), 0);
  assertEquals(lowerBoundOfWords(words, "a", 99), 3);
  assertEquals(lowerBoundOfWords(words, "a", Number.NaN), 0);
  assertEquals(lowerBoundOfWords(words, "c", 1.5), 2);
});

Deno.test("lowerBoundOfWords: prototype names and hostile words agree with a scan", () => {
  const words = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "Apple",
    "apple",
    `${String.fromCharCode(0x430)}pple`,
  ]
    .sort();
  for (const word of [...words, "", "zzz", String.fromCharCode(0xffff)]) {
    assertEquals(
      lowerBoundOfWords(words, word),
      scanned(words, word),
      JSON.stringify(word.slice(0, 20)),
    );
  }
});
