import { assert, assertEquals } from "@std/assert";
import {
  checkBudget,
  keystrokesOf,
  run,
  searchCorpus,
  type SearchResult,
  TYPED,
  TYPO_PHRASES,
  VOCABULARY,
} from "../search.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (queryP95Ms: number, memoryMb = 100, queryMaxMs = 1): SearchResult => ({
  blocks: 100_000,
  vocabulary: 60_000,
  words: 60_000,
  buildMs: 10_000,
  memoryMb,
  queries: 300,
  queryP50Ms: 1,
  queryP95Ms,
  queryMaxMs,
  typoP95Ms: 2,
  editP95Ms: 0.2,
});

const FILE = budgetsFile([
  { id: "search.query.100k.mid", limit: 30 },
  { id: "search.query.100k.weak", limit: 80 },
  { id: "search.memory.100k", limit: 150, unit: "MB" },
  { id: "search.edit-searchable", limit: 200 },
  { id: "search.rebuild.100k.weak", limit: 120_000 },
]);

Deno.test("bench search: typing, memory, an edit and the build are each held to a budget", () => {
  assertEquals(checkBudget(FILE, result(30, 150, 80)), []);
  assertEquals(checkBudget(FILE, result(30.1)), ["search.query.100k.mid: 30.1 ms against 30 ms"]);
  assertEquals(checkBudget(FILE, result(1, 150.5)), [
    "search.memory.100k: 150.5 MB against 150 MB",
  ]);
  assertEquals(checkBudget(FILE, result(1, 100, 80.1)), [
    "search.query.100k.weak: 80.1 ms against 80 ms",
  ]);
  assertEquals(checkBudget(FILE, result(Number.NaN, 100, Number.NaN)), [
    "no query was timed",
    "no query was timed",
  ]);
  assertEquals(checkBudget({}, result(1)).length, 5);
});

Deno.test("bench search: a budgets file missing the weak query budget is a miss, not a pass", () => {
  const without = budgetsFile([
    { id: "search.query.100k.mid", limit: 30 },
    { id: "search.memory.100k", limit: 150, unit: "MB" },
    { id: "search.edit-searchable", limit: 200 },
    { id: "search.rebuild.100k.weak", limit: 120_000 },
  ]);
  assertEquals(checkBudget(without, result(1)), ["search.query.100k.weak has no budget"]);
});

Deno.test("bench search: the corpus is the same every run, spread over boards and kinds", () => {
  const first = searchCorpus(200);
  assertEquals(first, searchCorpus(200));
  assertEquals(new Set(first.map((block) => block.board)).size, 100);
  assert(new Set(first.map((block) => block.kind)).size > 1);
  assert(first.every((block) => block.text.length > 0));
});

Deno.test("bench search: a larger dictionary draws more different words from the same seed", () => {
  const words = (corpus: ReturnType<typeof searchCorpus>) =>
    new Set(corpus.flatMap((block) => block.text.split(" "))).size;
  const small = words(searchCorpus(5_000));
  const large = words(searchCorpus(5_000, 7, VOCABULARY * 5));
  assert(large > small, `${large} words against ${small}`);
  assertEquals(searchCorpus(300, 7, VOCABULARY * 5), searchCorpus(300, 7, VOCABULARY * 5));
});

Deno.test("bench search: the keystrokes are every start of every phrase, the typos told apart", () => {
  const keystrokes = keystrokesOf();
  assertEquals(keystrokes.length, TYPED.reduce((sum, phrase) => sum + phrase.length, 0));
  assertEquals(keystrokes[0], { query: "b", typo: false });
  const typos = keystrokes.filter((keystroke) => keystroke.typo);
  assertEquals(typos.length, [...TYPO_PHRASES].reduce((sum, phrase) => sum + phrase.length, 0));
  assertEquals(keystrokesOf([]), []);
  assertEquals(keystrokesOf(["recieve"]).at(-1), { query: "recieve", typo: true });
});

Deno.test("bench search: a vault of tables is read from their cells, the same every run", () => {
  const tables = searchCorpus(100, 7, VOCABULARY, true);
  assertEquals(tables, searchCorpus(100, 7, VOCABULARY, true));
  assert(tables.every((block) => block.kind === "table" && block.text.includes("\t")));
  // The mixed corpus holds tables too, read the same way.
  assert(searchCorpus(200).some((block) => block.kind === "table" && block.text.includes("\t")));
  assertEquals(run(300, VOCABULARY, true).blocks, 300);
});

Deno.test("bench search: a small run builds, types, edits and measures", () => {
  const measured = run(2_000);
  assertEquals(measured.blocks, 2_000);
  assertEquals(measured.vocabulary, VOCABULARY);
  // Times are held to their budgets by `deno task benchmark:search`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.queryP95Ms) && Number.isFinite(measured.editP95Ms));
  assert(Number.isFinite(measured.typoP95Ms) && measured.queryMaxMs >= measured.queryP95Ms);
  assert(measured.queries > 0);
});

Deno.test("bench search: the real budgets file holds every budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1, 1)), []);
});
