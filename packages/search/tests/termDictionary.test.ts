import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { seededRandom } from "@notorious/model";
import { type FoundWord, PENDING_LIMIT, TermDictionary } from "../module.ts";

/**
 * The edit distance between `left` and `right` counting a swap of neighbors as one edit, worked
 * out the slow, plain way, to check the dictionary's walk against.
 */
function distance(left: string, right: string): number {
  const rows = Array.from(
    { length: left.length + 1 },
    (_, row) => Array.from({ length: right.length + 1 }, (_, column) => row === 0 ? column : 0),
  );
  for (let row = 1; row <= left.length; row++) {
    const current = rows[row] ?? [];
    const above = rows[row - 1] ?? [];
    current[0] = row;
    for (let column = 1; column <= right.length; column++) {
      const same = left[row - 1] === right[column - 1];
      let best = Math.min(
        (above[column - 1] ?? 0) + (same ? 0 : 1),
        (current[column - 1] ?? 0) + 1,
        (above[column] ?? 0) + 1,
      );
      const swapped = row > 1 && column > 1 && left[row - 1] === right[column - 2] &&
        left[row - 2] === right[column - 1] && !same;
      if (swapped) best = Math.min(best, (rows[row - 2]?.[column - 2] ?? 0) + 1);
      current[column] = best;
    }
  }
  return rows[left.length]?.[right.length] ?? Infinity;
}

/**
 * The closest distance from `sought` to any start of `word`.
 */
function startDistance(sought: string, word: string): number {
  let least = Infinity;
  for (let end = 0; end <= word.length; end++) {
    least = Math.min(least, distance(word.slice(0, end), sought));
  }
  return least;
}

function sortFound(found: FoundWord[]): string[] {
  return found.map((each) => `${each.word}:${each.edits}`).sort();
}

function dictionaryOf(words: readonly string[]): TermDictionary {
  const dictionary = new TermDictionary();
  for (const word of words) dictionary.add(word);
  return dictionary;
}

Deno.test("dictionary: a prefix finds every word it begins, itself included", () => {
  const dictionary = dictionaryOf(["budget", "budgets", "bud", "buy", "abud", "budgeting"]);
  const found: string[] = [];
  dictionary.withStart("bud", (word) => found.push(word));
  assertEquals(found.sort(), ["bud", "budget", "budgeting", "budgets"]);
  const none: string[] = [];
  dictionary.withStart("zz", (word) => none.push(word));
  assertEquals(none, []);
  assertEquals(dictionary.size, 6);
});

Deno.test("dictionary: a typo, a missing or extra letter and a swap are each one edit", () => {
  const dictionary = dictionaryOf(["receive", "recipe", "relieve", "deceive", "schedule"]);
  assertEquals(sortFound(dictionary.near("recieve", 1, false)), ["receive:1", "relieve:1"]);
  assertEquals(sortFound(dictionary.near("shedule", 1, false)), ["schedule:1"]);
  assertEquals(sortFound(dictionary.near("scheduule", 1, false)), ["schedule:1"]);
  assertEquals(sortFound(dictionary.near("schedulx", 1, false)), ["schedule:1"]);
  assertEquals(dictionary.near("xyzxyzx", 2, false), []);
  // As a start: the word being typed matches words whose start is near it.
  assertEquals(sortFound(dictionary.near("recie", 1, true)), [
    "receive:1",
    "recipe:1",
    "relieve:1",
  ]);
});

Deno.test("dictionary: the walk finds exactly what the plain distance does", () => {
  // Random words over a small alphabet share starts often, which is what the walk skips over.
  const random = seededRandom(3);
  const letters = "abcde";
  const word = (length: number) =>
    Array.from({ length }, () => letters[Math.floor(random() * letters.length)] ?? "a").join("");
  const words = [
    ...new Set(Array.from({ length: 2_500 }, () => word(2 + Math.floor(random() * 7)))),
  ];
  // More words than PENDING_LIMIT, so both the sorted list and the waiting one are walked.
  assert(words.length > PENDING_LIMIT);
  const dictionary = dictionaryOf(words);
  for (let round = 0; round < 25; round++) {
    const sought = word(2 + Math.floor(random() * 7));
    for (const edits of [1, 2]) {
      const expected = words.filter((each) => distance(each, sought) <= edits)
        .map((each) => `${each}:${distance(each, sought)}`).sort();
      assertEquals(
        sortFound(dictionary.near(sought, edits, false)),
        expected,
        `${sought} ${edits}`,
      );
      const starts = words.filter((each) => startDistance(sought, each) <= edits);
      const asStart = dictionary.near(sought, edits, true).map((each) => each.word).sort();
      assertEquals(asStart, starts.sort(), `start ${sought} ${edits}`);
    }
  }
});

Deno.test("dictionary: retain keeps only the words asked for, waiting ones included", () => {
  const dictionary = dictionaryOf(["alpha", "beta", "gamma"]);
  dictionary.retain((word) => word !== "beta");
  assertEquals(dictionary.size, 2);
  const found: string[] = [];
  dictionary.withStart("", (word) => found.push(word));
  assertEquals(found, ["alpha", "gamma"]);
});

Deno.test("dictionary: edge: no edits allowed, an empty word, an empty dictionary", () => {
  const dictionary = dictionaryOf(["one", "two"]);
  assertEquals(dictionary.near("one", -1, false), []);
  assertEquals(sortFound(dictionary.near("one", 0, false)), ["one:0"]);
  // A start no longer than the edits allowed is near every word.
  assertEquals(sortFound(dictionary.near("x", 1, true)), ["one:1", "two:1"]);
  assertEquals(new TermDictionary().near("anything", 2, true), []);
  // A word longer than any held is beyond reach of two edits.
  assertEquals(dictionary.near("onexxxxx", 2, false), []);
});

Deno.test("hostile: inherited property names are only words", async () => {
  await expectPrototypeUntouched(() => {
    const dictionary = dictionaryOf(PROTOTYPE_WORDS);
    for (const word of PROTOTYPE_WORDS) {
      const found: string[] = [];
      dictionary.withStart(word, (each) => found.push(each));
      assert(found.includes(word), word);
      assert(dictionary.near(word, 1, false).some((each) => each.word === word), word);
    }
  });
});

Deno.test("hostile: a dictionary of 100,000 words walks a two-typo search quickly", () => {
  const random = seededRandom(9);
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const words = new Set<string>();
  while (words.size < 100_000) {
    const length = 3 + Math.floor(random() * 10);
    words.add(Array.from({ length }, () => letters[Math.floor(random() * 26)] ?? "a").join(""));
  }
  const dictionary = dictionaryOf([...words]);
  const start = performance.now();
  for (const sought of ["interveiw", "schedulee", "abcdefghi", "zzzzzzzzz"]) {
    dictionary.near(sought, 2, true);
  }
  // Generous on purpose: the test suite runs files in parallel. The benchmark holds the budget.
  assertFasterThan(performance.now() - start, 2_000, "the time limit");
});
