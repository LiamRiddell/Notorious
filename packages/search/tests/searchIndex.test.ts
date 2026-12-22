import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
} from "#test-kit";
import {
  allowedTypos,
  type IndexedBlock,
  MAX_EXPANSIONS,
  MAX_RESULTS,
  SearchIndex,
  TopScores,
} from "../module.ts";

/**
 * A note on board `b1` holding `text`.
 */
function note(id: string, text: string, board = "b1"): IndexedBlock {
  return { id, board, kind: "note", title: "", text };
}

function idsOf(index: SearchIndex, query: string, options = {}): string[] {
  return index.search(query, options).hits.map((hit) => hit.id);
}

function sample(): SearchIndex {
  const index = new SearchIndex();
  index.set(note("a", "We need to receive the budget by Friday"));
  index.set(note("b", "Café opening budget 1,500"));
  index.set({ id: "c", board: "b2", kind: "frame", title: "Budget review", text: "" });
  index.set(note("d", "Roadmap for the next quarter", "b2"));
  return index;
}

Deno.test("search index: a word finds every block holding it, rarer matches ranked first", () => {
  const index = sample();
  assertEquals(idsOf(index, "budget ").sort(), ["a", "b", "c"]);
  // A title counts twice, and a short block beats a long one with the word once.
  assertEquals(idsOf(index, "budget ")[0], "c");
  assertEquals(idsOf(index, "roadmap "), ["d"]);
  assertEquals(index.search("nothing ").total, 0);
});

Deno.test("search index: the word being typed matches the words it begins", () => {
  const index = sample();
  assertEquals(idsOf(index, "budg").sort(), ["a", "b", "c"]);
  assertEquals(idsOf(index, "fri"), ["a"]);
  // With a space after it the word is finished and must match whole.
  assertEquals(idsOf(index, "fri "), []);
  assertEquals(index.search("budg").words, ["budget"]);
});

Deno.test("search index: every word must match, and typos are forgiven by word length", () => {
  const index = sample();
  assertEquals(idsOf(index, "review budg"), ["c"]);
  assertEquals(idsOf(index, "budget roadmap"), []);
  assertEquals(idsOf(index, "recieve"), ["a"]);
  assertEquals(idsOf(index, "budegt "), idsOf(index, "budget "));
  // Four letters allow no typo: `fiday` is five and allows one, `frday` too.
  assertEquals(idsOf(index, "frday "), ["a"]);
  assertEquals(idsOf(index, "bxdg "), []);
  assertEquals([0, 4, 5, 8, 9, 64].map(allowedTypos), [0, 0, 1, 1, 2, 2]);
});

Deno.test("search index: accents and case do not matter, and numbers are words", () => {
  const index = sample();
  assertEquals(idsOf(index, "CAFE "), ["b"]);
  assertEquals(idsOf(index, "café budget"), ["b"]);
  assertEquals(idsOf(index, "1,500"), ["b"]);
});

Deno.test("search index: boards and kinds narrow the results, and the total counts what passes", () => {
  const index = sample();
  assertEquals(idsOf(index, "budget ", { boards: ["b1"] }).sort(), ["a", "b"]);
  assertEquals(idsOf(index, "budget ", { kinds: ["frame"] }), ["c"]);
  assertEquals(index.search("budget ", { boards: ["b2"], kinds: ["note"] }).total, 0);
  assertEquals(index.search("budget ", { limit: 1 }).hits.length, 1);
  assertEquals(index.search("budget ", { limit: 1 }).total, 3);
});

Deno.test("search index: replacing a block re-reads its words, and removing it forgets them", () => {
  const index = sample();
  index.set(note("a", "Nothing about money"));
  assertEquals(idsOf(index, "budget ").sort(), ["b", "c"]);
  assertEquals(idsOf(index, "money "), ["a"]);
  assert(index.remove("b1", "a"));
  assertEquals(index.remove("b1", "a"), false);
  assertEquals(index.remove("b2", "b"), false, "an id is found on its own board only");
  assertEquals(idsOf(index, "money "), []);
  assertEquals(index.has("b1", "a"), false);
  assertEquals(index.sizeOf("b2"), 2);
  assertEquals(index.removeBoard("b2"), 2);
  assertEquals(idsOf(index, "budget "), ["b"]);
  assertEquals(index.size, 1);
});

Deno.test("search index: the same block id on two boards is two blocks", () => {
  const index = new SearchIndex();
  index.set(note("same", "copied board text", "b1"));
  index.set(note("same", "copied board text", "b2"));
  assertEquals(index.size, 2);
  assertEquals(index.search("copied ").hits.map((hit) => hit.board), ["b1", "b2"]);
  index.remove("b1", "same");
  assertEquals(index.search("copied ").hits.map((hit) => hit.board), ["b2"]);
  assertEquals(index.sizeOf("b1"), 0);
});

Deno.test("search index: compacting keeps every answer and drops the removed entries", () => {
  const index = new SearchIndex();
  for (let at = 0; at < 300; at++) index.set(note(`n${at}`, `alpha beta${at % 7} gamma`));
  const before = idsOf(index, "alpha beta3 ", { limit: MAX_RESULTS });
  for (let at = 0; at < 300; at += 2) index.remove("b1", `n${at}`);
  for (let at = 0; at < 300; at += 2) index.set(note(`n${at}`, `alpha beta${at % 7} gamma`));
  const entriesBefore = index.counts.entries;
  index.compact();
  assert(index.counts.entries < entriesBefore, "the removed entries are gone");
  assertEquals(idsOf(index, "alpha beta3 ", { limit: MAX_RESULTS }).sort(), before.sort());
  // A word no block holds any more leaves the dictionary too.
  index.set(note("lonely", "zebra"));
  index.remove("b1", "lonely");
  index.compact();
  assertEquals(index.search("zebr").words, []);
});

Deno.test("search index: removals rewrite the lists by themselves once half are skipped", () => {
  const index = new SearchIndex();
  for (let at = 0; at < 30_000; at++) index.set(note(`n${at}`, "one two three"));
  for (let at = 0; at < 20_000; at++) index.remove("b1", `n${at}`);
  // 60,000 entries were skipped against 30,000 live: the lists were rewritten on the way.
  assert(index.counts.entries < 60_000, `${index.counts.entries} entries`);
  assertEquals(index.search("two ").total, 10_000);
});

Deno.test("search index: a first letter reads at most its commonest longer words", () => {
  const index = new SearchIndex();
  for (let at = 0; at < 200; at++) index.set(note(`n${at}`, `b${at}word common`));
  const answer = index.search("b");
  assertEquals(answer.words.length, MAX_EXPANSIONS);
  assertEquals(answer.total, MAX_EXPANSIONS);
});

Deno.test("search index: equal scores answer in the order the blocks were added", () => {
  const index = new SearchIndex();
  for (let at = 0; at < 50; at++) index.set(note(`n${at}`, "same words"));
  assertEquals(idsOf(index, "same ", { limit: 5 }), ["n0", "n1", "n2", "n3", "n4"]);
});

Deno.test("top scores: keeps the best, ties to the lower number, best first", () => {
  const top = new TopScores(3);
  for (const [number, score] of [[5, 1], [1, 9], [2, 3], [3, 3], [4, 7], [0, 3]]) {
    top.offer(number ?? 0, score ?? 0);
  }
  assertEquals(top.sorted(), [[1, 9], [4, 7], [0, 3]]);
  assertEquals(new TopScores(0).sorted(), []);
  const one = new TopScores(Number.NaN);
  one.offer(1, 1);
  one.offer(2, 2);
  assertEquals(one.sorted(), [[2, 2]]);
});

Deno.test("search index: edge: an empty index, empty queries and every numeric limit", () => {
  assertEquals(new SearchIndex().search("anything"), { total: 0, hits: [], words: [] });
  const index = sample();
  for (const query of ["", "   ", "\r\n", "...", "​"]) {
    assertEquals(index.search(query).total, 0, JSON.stringify(query));
  }
  for (const limit of NUMERIC_EDGES) {
    const hits = index.search("budget ", { limit }).hits.length;
    assert(hits >= 1 && hits <= 3, String(limit));
  }
});

Deno.test("hostile: inherited property names as ids, boards, kinds and words are only names", async () => {
  await expectPrototypeUntouched(() => {
    const index = new SearchIndex();
    for (const word of PROTOTYPE_WORDS) {
      index.set({ id: word, board: word, kind: word, title: word, text: `${word} shared` });
    }
    assertEquals(index.size, PROTOTYPE_WORDS.length);
    assertEquals(index.search("shared ", { limit: MAX_RESULTS }).total, PROTOTYPE_WORDS.length);
    for (const word of PROTOTYPE_WORDS) {
      assert(index.has(word, word), word);
      assertEquals(index.search("shared ", { boards: [word] }).hits.map((hit) => hit.id), [word]);
    }
    for (const word of PROTOTYPE_WORDS) index.remove(word, word);
    assertEquals(index.size, 0);
    assertEquals(index.search("constructor").total, 0);
  });
});

Deno.test("hostile: markup, regex characters and look-alikes are read as text", () => {
  const index = new SearchIndex();
  index.set(note("x", "<img src=x onerror=alert(1)> (a+)+$ [budget] .*"));
  index.set(note("y", "budgеt with a Cyrillic е"));
  assertEquals(idsOf(index, "onerror "), ["x"]);
  // A pattern is only its words: here the word `a`, which both blocks hold.
  assertEquals(idsOf(index, "(a+)+$ ").sort(), ["x", "y"]);
  assertEquals(idsOf(index, ".*"), []);
  // A look-alike letter is another word, but one edit away, so a long enough word still finds it.
  assertEquals(idsOf(index, "budget ").sort(), ["x", "y"]);
  assertEquals(idsOf(index, "bud​get "), idsOf(index, "budget "));
});

Deno.test("hostile: every text edge indexes and searches without throwing", () => {
  const index = new SearchIndex();
  TEXT_EDGES.forEach((text, at) => index.set(note(`edge-${at}`, text)));
  for (const text of TEXT_EDGES) {
    const answer = index.search(text);
    assert(answer.total >= 0 && answer.hits.every((hit) => Number.isFinite(hit.score)));
  }
});

Deno.test("hostile: a block of a million characters is read up to the limit, quickly", () => {
  const index = new SearchIndex();
  const start = performance.now();
  index.set(note("huge", `${"word ".repeat(250_000)}needle`));
  assertFasterThan(performance.now() - start, 5_000, "the time limit");
  assertEquals(idsOf(index, "word "), ["huge"]);
  assertEquals(idsOf(index, "needle "), []);
});

/**
 * Every query's answer on `index`, for comparing two indexes.
 */
function answersOf(index: SearchIndex): unknown[] {
  return ["budget", "budg", "recieve", "review budg", "roadmap ", "café", "1,500"].map((query) =>
    index.search(query)
  );
}

Deno.test("search index: a board's entries set again answer as the blocks did", () => {
  const index = sample();
  const copy = new SearchIndex();
  for (const board of ["b1", "b2"]) {
    for (const block of index.entriesOf(board)) assert(copy.setEntries(board, block));
  }
  assertEquals(answersOf(copy), answersOf(index));
  assertEquals(copy.size, index.size);
  assertEquals(index.entriesOf("b1").map((block) => block.id), ["a", "b"]);
  const frame = index.entriesOf("b2").find((block) => block.id === "c");
  // A title word counts twice.
  assertEquals(frame, { id: "c", kind: "frame", words: ["budget", "review"], counts: [2, 2] });
  assertEquals(index.entriesOf("none"), []);
});

Deno.test("search index: entries read after replacing, removing and rewriting stay right", () => {
  const index = new SearchIndex();
  for (let at = 0; at < 30; at++) {
    index.set(note(`n${at}`, `alpha beta ${at % 3 === 0 ? "alpha" : ""}`));
  }
  index.set(note("n4", "gamma gamma gamma"));
  for (let at = 10; at < 20; at++) index.remove("b1", `n${at}`);
  index.compact();
  const byId = new Map(index.entriesOf("b1").map((block) => [block.id, block]));
  assertEquals(byId.size, 20);
  assertEquals(byId.get("n3"), {
    id: "n3",
    kind: "note",
    words: ["alpha", "beta"],
    counts: [2, 1],
  });
  assertEquals(byId.get("n4"), { id: "n4", kind: "note", words: ["gamma"], counts: [3] });
  assertEquals(byId.has("n15"), false);
});

Deno.test("search index: entries that do not agree are refused and change nothing", () => {
  const index = sample();
  const before = answersOf(index);
  const refused = [
    { id: "x", kind: "note", words: ["budget"], counts: [] },
    { id: "x", kind: "note", words: ["budget", "budget"], counts: [1, 1] },
    { id: "x", kind: "note", words: ["budget"], counts: [0] },
    { id: "x", kind: "note", words: ["budget"], counts: [-1] },
    { id: "x", kind: "note", words: ["budget"], counts: [1.5] },
    { id: "a", kind: "note", words: ["budget"], counts: [Number.NaN] },
  ];
  for (const block of refused) assertEquals(index.setEntries("b1", block), false);
  for (const edge of NUMERIC_EDGES) {
    const fits = Number.isSafeInteger(edge) && edge > 0;
    const copy = new SearchIndex();
    assertEquals(
      copy.setEntries("b1", { id: "x", kind: "note", words: ["w"], counts: [edge] }),
      fits,
    );
  }
  assertEquals(answersOf(index), before);
  // A block with no words at all is held, and found by nothing.
  assert(index.setEntries("b1", { id: "empty", kind: "note", words: [], counts: [] }));
  assert(index.has("b1", "empty"));
});

Deno.test("search index: entries named after inherited properties are only words", async () => {
  await expectPrototypeUntouched(() => {
    const index = new SearchIndex();
    for (const word of PROTOTYPE_WORDS) {
      assert(index.setEntries(word, { id: word, kind: "note", words: [word], counts: [1] }));
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(index.entriesOf(word), [{ id: word, kind: "note", words: [word], counts: [1] }]);
    }
    return Promise.resolve();
  });
});

Deno.test("search index: counts survive in a list's packed entries across growth, many blocks and rewrites", () => {
  const index = new SearchIndex();
  // Past 2,048 blocks a packed entry no longer fits 31 bits: the counts must still read back.
  for (let at = 0; at < 6_000; at++) {
    index.set(note(`n${at}`, `${"echo ".repeat((at % 9) + 1)}unique${at}`));
  }
  for (let at = 0; at < 6_000; at += 3) index.remove("b1", `n${at}`);
  index.compact();
  const counted = new Map(index.entriesOf("b1").map((block) => [block.id, block]));
  assertEquals(counted.size, 4_000);
  for (const [id, block] of counted) {
    const at = Number(id.slice(1));
    assertEquals(block.counts[block.words.indexOf("echo")], (at % 9) + 1, id);
    assertEquals(block.counts[block.words.indexOf(`unique${at}`)], 1, id);
  }
  // A near spelling also matches, but the exact word ranks first.
  assertEquals(index.search("unique5999 ").hits[0]?.id, "n5999");
  assertEquals(index.search("echo ").total, 4_000);
});

Deno.test("search index: a count past what a packed entry holds is held to it, never read as another block", () => {
  const index = new SearchIndex();
  index.set(note("first", "alpha"));
  assert(
    index.setEntries("b1", { id: "big", kind: "note", words: ["alpha"], counts: [5_000_000] }),
  );
  index.set(note("last", "alpha"));
  // The huge count neither spills into the block number beside it nor hides another block.
  assertEquals(idsOf(index, "alpha ").sort(), ["big", "first", "last"]);
  const big = index.entriesOf("b1").find((block) => block.id === "big");
  assertEquals(big?.counts, [1_048_575]);
  assertEquals(index.entriesOf("b1").find((block) => block.id === "last")?.counts, [1]);
});

Deno.test("search index: a word held by one block each in many blocks keeps a list as long as its blocks", () => {
  const index = new SearchIndex();
  for (let at = 0; at < 1_000; at++) index.set(note(`n${at}`, `shared rare${at}`));
  assertEquals(index.counts.words, 1_001);
  assertEquals(index.counts.entries, 2_000);
  assertEquals(index.search("shared ").total, 1_000);
  assertEquals(idsOf(index, "rare512 ")[0], "n512");
});

Deno.test("search index: an exact query reads each word as written, never a longer form or a near spelling", () => {
  const index = new SearchIndex();
  index.set({ id: "a", board: "b1", kind: "boardLink", title: "", text: "linkedboardabcdefghij" });
  index.set({ id: "c", board: "b1", kind: "boardLink", title: "", text: "linkedboardabcdefghik" });
  // As a person types it, the near spelling and the longer form find both cards.
  assertEquals(index.search("linkedboardabcdefghij").hits.length, 2);
  assertEquals(index.search("linkedboardabcd").hits.length, 2);
  // Exactly, only the card holding the word, and nothing for a word the index does not hold.
  assertEquals(index.search("linkedboardabcdefghij", { exact: true }).hits.map((hit) => hit.id), [
    "a",
  ]);
  assertEquals(index.search("linkedboardabcd", { exact: true }).hits, []);
  assertEquals(index.search("__proto__ constructor", { exact: true }).hits, []);
  assertEquals(index.search("", { exact: true }).hits, []);
});
