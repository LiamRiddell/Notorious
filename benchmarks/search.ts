/**
 * @module
 * The search benchmark (ADR-0145): a vault of 100,000 blocks over 100 boards, its words drawn
 * the way a language's are (a few common, most rare), indexed by `SearchIndex`, then queried
 * the way a person types: a word at a time, a letter at a time, with typos among them. Each
 * keystroke's query is timed, and the 95th percentile is held to `search.query.100k.mid`
 * (30 ms). Building the whole index is held to `search.rebuild.100k.weak`, its memory to
 * `search.memory.100k`, and replacing one block after an edit to `search.edit-searchable`.
 *
 * The run is made twice: on the 60,000 words above, and on a dictionary five times larger,
 * since a real vault holds more distinct words (names, numbers, ids) than the made-up one and
 * the typo walk reads every word of the dictionary it cannot skip (ADR-0145 addendum). Each run
 * is held to the same budgets, and the typo walk's cost is reported on its own.
 *
 * The same budgets are held through the core and the real search worker by
 * `benchmarks/searchWorker.ts`.
 *
 * Run with `deno task benchmark:search [blocks]`.
 */
import { seededRandom } from "@notorious/model";
import type { TableData } from "@notorious/protocol";
import { type IndexedBlock, searchBlockOf, SearchIndex } from "@notorious/search";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, pick, roundToTenth } from "./sampling.ts";

/**
 * How many different words the vault's text draws from.
 */
export const VOCABULARY = 60_000;

/**
 * How many times larger the second run's dictionary is: a real vault holds more distinct words
 * than the made-up one (ADR-0145, Consequences).
 */
export const LARGE_VOCABULARY_FACTOR = 5;

/**
 * The boards the blocks are spread over.
 */
export const BOARDS = 100;

/**
 * Kinds of block, as a board holds them.
 */
const KINDS = ["note", "sticky", "shape", "frame", "text", "table"] as const;

/**
 * Words people search for, mixed into the text as common words are.
 */
const COMMON = [
  "budget",
  "meeting",
  "roadmap",
  "customer",
  "design",
  "review",
  "launch",
  "pricing",
  "research",
  "interview",
  "feedback",
  "receive",
  "schedule",
  "estimate",
  "quarter",
  "hiring",
] as const;

/**
 * The phrases typed, a letter at a time: common words, rare ones, two words, and typos.
 */
export const TYPED = [
  "budget",
  "roadmap review",
  "customer feedback",
  "recieve",
  "shedule",
  "pricing quarter",
  "interveiw notes",
  "launch",
  "estimate hiring",
  "design",
] as const;

/**
 * The phrases of `TYPED` that are misspelled: the words they are meant for are found by the typo
 * walk.
 */
export const TYPO_PHRASES: ReadonlySet<string> = new Set([
  "recieve",
  "shedule",
  "interveiw notes",
]);

/**
 * One measured run.
 */
export interface SearchResult {
  readonly blocks: number;
  /**
   * How many different words the corpus draws its text from.
   */
  readonly vocabulary: number;
  readonly words: number;
  readonly buildMs: number;
  readonly memoryMb: number;
  readonly queries: number;
  readonly queryP50Ms: number;
  readonly queryP95Ms: number;
  /**
   * The slowest keystroke, which the weak-laptop budget holds (ADR-0145 addendum).
   */
  readonly queryMaxMs: number;
  /**
   * The 95th percentile of the keystrokes of the misspelled phrases alone: the typo walk's cost.
   */
  readonly typoP95Ms: number;
  readonly editP95Ms: number;
}

/**
 * A made-up word for `rank`: letters from a fixed alphabet, so the vault's words look like a
 * language's and share starts the way real words do.
 */
function wordFor(rank: number): string {
  const syllables = ["ka", "lo", "mi", "ne", "ru", "sa", "te", "vo", "pi", "da", "ge", "zu"];
  let word = "";
  let value = rank + 1;
  while (value > 0) {
    word += syllables[value % syllables.length] ?? "";
    value = Math.floor(value / syllables.length);
  }
  return word;
}

/**
 * A table whose cells hold `words`, as a person fills one (#1480): three to six columns of
 * one to three words a cell, then as many rows as the words fill.
 */
function tableOfWords(words: readonly string[], random: () => number): TableData {
  const columns = Array.from({ length: 3 + Math.floor(random() * 4) }, (_unused, at) => ({
    id: `c${at}`,
    name: words[at] ?? `Column ${at}`,
    type: "text" as const,
    order: `V${String(at).padStart(2, "0")}`,
  }));
  const rows: TableData["rows"][number][] = [];
  let at = columns.length;
  while (at < words.length) {
    const cells: Record<string, string> = {};
    for (const column of columns) {
      const take = 1 + Math.floor(random() * 3);
      cells[column.id] = words.slice(at, at + take).join(" ");
      at += take;
    }
    rows.push({ id: `r${rows.length}`, order: `V${String(rows.length).padStart(4, "0")}`, cells });
  }
  return { columns, rows };
}

/**
 * `count` blocks of a vault, seeded so every run indexes the same text. Word ranks follow
 * Zipf's law: the nth commonest word appears about 1/n as often as the commonest. A table is
 * indexed the way the app reads it, from its cells (#1480), and with `tablesOnly` every block is
 * a table, a vault of nothing else.
 */
export function searchCorpus(
  count: number,
  seed = 7,
  vocabularySize = VOCABULARY,
  tablesOnly = false,
): IndexedBlock[] {
  const random = seededRandom(seed);
  const vocabulary = Array.from({ length: vocabularySize }, (_, rank) => wordFor(rank));
  const blocks: IndexedBlock[] = [];
  for (let at = 0; at < count; at++) {
    const length = 5 + Math.floor(random() * 75);
    const words: string[] = [];
    for (let word = 0; word < length; word++) {
      // One word in eight is one people search for; the rest follow Zipf's law.
      const zipf = Math.floor(Math.pow(vocabularySize, random())) - 1;
      words.push(random() < 0.125 ? pick(COMMON, random, "word") : vocabulary[zipf] ?? "");
    }
    const kind = tablesOnly ? "table" : pick(KINDS, random, "kind");
    const board = `board-${at % BOARDS}`;
    if (kind === "table") {
      const table = tableOfWords(words, random);
      const block = { id: `block-${at}`, kind, title: "", text: "", table };
      blocks.push({ ...searchBlockOf(block, new Map()), board });
      continue;
    }
    blocks.push({
      id: `block-${at}`,
      board,
      kind,
      title: kind === "frame" ? words.slice(0, 3).join(" ") : "",
      text: words.join(" "),
    });
  }
  return blocks;
}

/**
 * Collects garbage when the runtime was started with `--expose-gc`.
 */
function collect(): void {
  const collector: unknown = Reflect.get(globalThis, "gc");
  if (typeof collector === "function") Reflect.apply(collector, globalThis, []);
}

/**
 * Every query the field sends as `phrases` are typed a letter at a time, in order, each with
 * whether its phrase is a misspelled one.
 */
export function keystrokesOf(
  phrases: readonly string[] = TYPED,
): { readonly query: string; readonly typo: boolean }[] {
  return phrases.flatMap((phrase) =>
    Array.from({ length: phrase.length }, (_, at) => ({
      query: phrase.slice(0, at + 1),
      typo: TYPO_PHRASES.has(phrase),
    }))
  );
}

/**
 * Times each keystroke of each typed phrase, every query as the field would send it; the typo
 * phrases' keystrokes are told apart.
 */
function typeQueries(index: SearchIndex): { all: number[]; typos: number[] } {
  const all: number[] = [];
  const typos: number[] = [];
  for (let round = 0; round < 3; round++) {
    for (const { query, typo } of keystrokesOf()) {
      const start = performance.now();
      index.search(query);
      const elapsed = performance.now() - start;
      all.push(elapsed);
      if (typo) typos.push(elapsed);
    }
  }
  return { all, typos };
}

/**
 * Builds the index of `count` blocks, drawn from `vocabulary` different words, and measures
 * building, memory, typing and edits; with `tablesOnly`, over a vault of tables alone.
 */
export function run(count: number, vocabulary = VOCABULARY, tablesOnly = false): SearchResult {
  const corpus = searchCorpus(count, 7, vocabulary, tablesOnly);
  collect();
  const before = Deno.memoryUsage().heapUsed;
  const index = new SearchIndex();
  let start = performance.now();
  for (const block of corpus) index.set(block);
  const buildMs = performance.now() - start;
  collect();
  const memoryMb = (Deno.memoryUsage().heapUsed - before) / 1_048_576;
  typeQueries(index); // warm the code before measuring
  const typed = typeQueries(index);
  const times = typed.all.sort((left, right) => left - right);
  const typoTimes = typed.typos.sort((left, right) => left - right);
  // An edit replaces one block: its words are read again and its lists updated.
  const edits: number[] = [];
  const random = seededRandom(11);
  for (let edit = 0; edit < 500; edit++) {
    const block = pick(corpus, random, "block");
    start = performance.now();
    index.set({ ...block, text: `${block.text} ${pick(COMMON, random, "word")}` });
    edits.push(performance.now() - start);
  }
  edits.sort((left, right) => left - right);
  return {
    blocks: index.size,
    vocabulary,
    words: index.counts.words,
    buildMs: roundToTenth(buildMs),
    memoryMb: roundToTenth(memoryMb),
    queries: times.length,
    queryP50Ms: roundToTenth(percentile(times, 50)),
    queryP95Ms: roundToTenth(percentile(times, 95)),
    queryMaxMs: roundToTenth(percentile(times, 100)),
    typoP95Ms: roundToTenth(percentile(typoTimes, 95)),
    editP95Ms: roundToTenth(percentile(edits, 95)),
  };
}

/**
 * A line per budget `result` misses.
 */
export function checkBudget(file: unknown, result: SearchResult): string[] {
  return missedBudgets(file, [
    { id: "search.query.100k.mid", value: result.queryP95Ms, unmeasured: "no query was timed" },
    { id: "search.query.100k.weak", value: result.queryMaxMs, unmeasured: "no query was timed" },
    { id: "search.memory.100k", value: result.memoryMb, unmeasured: "no memory was measured" },
    { id: "search.edit-searchable", value: result.editP95Ms, unmeasured: "no edit was timed" },
    { id: "search.rebuild.100k.weak", value: result.buildMs, unmeasured: "nothing was built" },
  ]);
}

if (import.meta.main) {
  const blocks = Number(Deno.args[0] ?? "100000");
  const count = Number.isInteger(blocks) && blocks > 0 ? blocks : 100_000;
  const budgets = await readBudgetsFile();
  const misses: string[] = [];
  // The made-up dictionary first, then one five times larger, each held to the same budgets.
  for (const vocabulary of [VOCABULARY, VOCABULARY * LARGE_VOCABULARY_FACTOR]) {
    const result = run(count, vocabulary);
    printTable([result]);
    printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
    const label = vocabulary === VOCABULARY ? "" : `${vocabulary} words: `;
    misses.push(...checkBudget(budgets, result).map((line) => label + line));
  }
  // A vault of nothing but tables, each read from its cells, is held to the same budgets.
  const tables = run(count, VOCABULARY, true);
  printLine("A vault of tables alone:");
  printTable([tables]);
  printLine(
    JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, tables: true, ...tables }),
  );
  misses.push(...checkBudget(budgets, tables).map((line) => `tables: ${line}`));
  reportMisses(misses);
}
