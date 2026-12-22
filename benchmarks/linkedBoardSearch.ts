/**
 * @module
 * The cost of finding a board link by its board's name (#1745, ADR-0460), held to the search
 * budget `search.query.100k.mid`. The join happens when a query runs: the names of the vault's
 * boards are scanned for the query's words (`boardsNamed`), and for each board that matches, at
 * most eight, the index is asked for the board links that point at it. This builds the vault
 * `benchmarks/search.ts` builds, 100,000 blocks over 100 boards, adds a board link to each of
 * 1,000 boards in the vault's tree among 5,000 named boards, and times what a keystroke of a
 * board's name costs on top of the query itself: the scan and the worst case of eight asks. The
 * 95th percentile of the whole keystroke, the query and the join, is held to the budget.
 *
 * Run with `deno task benchmark:linked-board-search [blocks]`.
 */
import {
  boardsNamed,
  linkedBoardQuery,
  MAX_NAMED_BOARDS,
  searchBlockOf,
  SearchIndex,
} from "@notorious/search";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { BOARDS, searchCorpus } from "./search.ts";

/**
 * The boards the vault's tree names, of which `BOARDS` hold the blocks.
 */
export const NAMED_BOARDS = 5_000;

/**
 * The board links in the index, each pointing at a board of the tree.
 */
export const LINKS = 1_000;

/**
 * What a run measured, in milliseconds.
 */
export interface LinkedSearchResult {
  readonly blocks: number;
  readonly names: number;
  readonly matched: number;
  readonly joinP95Ms: number;
  readonly keystrokeP95Ms: number;
}

/**
 * A document id for board `at` of the tree, in the id alphabet.
 */
function documentOf(at: number): string {
  return `01JB8Q${at.toString(32).toUpperCase().padStart(20, "0")}`;
}

/**
 * Builds the index, then times the keystrokes of a board's name a letter at a time, each with the
 * query and the join, as the core runs them.
 */
export function run(count: number): LinkedSearchResult {
  // The made-up vault, then the tree's names and a board link to each of the first boards.
  const index = new SearchIndex();
  for (const block of searchCorpus(count)) index.set(block);
  const names = new Map<string, string>();
  for (let at = 0; at < NAMED_BOARDS; at++) {
    names.set(documentOf(at), `Project ${at % 97} plan ${at}`);
  }
  for (let at = 0; at < LINKS; at++) {
    const target = documentOf(at);
    const block = { id: `link-${at}`, kind: "boardLink", title: "", text: "", target };
    index.set({ ...searchBlockOf(block, new Map()), board: `board-${at % BOARDS}` });
  }
  const scope = Array.from({ length: BOARDS }, (_, board) => `board-${board}`);
  const keystrokes = [..."project 5"].map((_, at, letters) => letters.slice(0, at + 1).join(""));
  const joins: number[] = [];
  const whole: number[] = [];
  let matched = 0;
  for (let round = 0; round < 20; round++) {
    for (const query of keystrokes) {
      const started = performance.now();
      index.search(query, { boards: scope, limit: 20 });
      const joining = performance.now();
      const found = boardsNamed(names, query);
      for (const document of found) {
        index.search(linkedBoardQuery(document), {
          boards: scope,
          kinds: ["boardLink"],
          exact: true,
          limit: 20,
        });
      }
      const done = performance.now();
      joins.push(done - joining);
      whole.push(done - started);
      matched = Math.max(matched, found.length);
    }
  }
  return {
    blocks: count,
    names: NAMED_BOARDS,
    matched,
    joinP95Ms: roundToTenth(percentile([...joins].sort((left, right) => left - right), 95)),
    keystrokeP95Ms: roundToTenth(percentile([...whole].sort((left, right) => left - right), 95)),
  };
}

if (import.meta.main) {
  const given = Number(Deno.args[0] ?? "100000");
  const result = run(Number.isInteger(given) && given > 0 ? given : 100_000);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  printLine(`most boards asked for: ${MAX_NAMED_BOARDS}`);
  reportMisses(missedBudgets(await readBudgetsFile(), [{
    id: "search.query.100k.mid",
    value: result.keystrokeP95Ms,
    unmeasured: "no keystroke was timed",
  }]));
}
