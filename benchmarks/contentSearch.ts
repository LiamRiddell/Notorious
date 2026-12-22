/**
 * @module
 * The content search benchmark (ADR-0414 §8, #1675): search through pointers beside the board
 * index. A vault of 100,000 blocks is indexed as `benchmarks/search.ts` indexes it, and ten
 * datasets of 10,000 rows are held beside it as their own entries; each keystroke of the typed
 * phrases asks the board index and every dataset, and its 95th percentile is held to
 * `search.query.100k.mid` (30 ms), the budget that never rises. Ten datasets of 50,000 rows by
 * 20 columns, each capped at the core's search text, are held at once and their memory is held to
 * `search.dataset.memory` (150 MB). A vault of 5,000 content documents is asked, from a cold
 * start, which need reading again, held to `vault.walk.5k-docs` (2,000 ms).
 *
 * Run with `deno task benchmark:content-search [blocks]`.
 */
import { seededRandom } from "@notorious/model";
import { MAX_SEARCH_CONTENT_ENTRIES, type SearchContentRequest } from "@notorious/protocol";
import { type ContentFiles, ContentSearch, SearchIndex } from "@notorious/search";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { keystrokesOf, searchCorpus, VOCABULARY } from "./search.ts";
import { percentile, pick, roundToTenth } from "./sampling.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

const VAULT = "01JB8Q00000000000000000VAT";

/**
 * The letters of a vault id.
 */
const ID_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * What a run measured.
 */
export interface ContentSearchResult {
  readonly blocks: number;
  readonly datasets: number;
  readonly rows: number;
  readonly queries: number;
  readonly queryP50Ms: number;
  readonly queryP95Ms: number;
  readonly datasetMemoryMb: number;
  readonly walkDocuments: number;
  readonly walkMs: number;
}

/**
 * The `number`th asset's id: a vault id, the same on every run.
 */
export function assetId(number: number): string {
  let tail = "";
  let left = number;
  for (let at = 0; at < 10; at++) {
    tail = (ID_LETTERS[left % 32] ?? "0") + tail;
    left = Math.floor(left / 32);
  }
  return `01JB8Q0000000000${tail}`;
}

/**
 * Files kept in memory, for a run that measures search and not the disk.
 */
function memoryFiles(): ContentFiles {
  const files = new Map<string, Uint8Array>();
  return {
    read: (file, vault, name) => Promise.resolve(files.get(`${file}/${vault}/${name}`) ?? null),
    write: (file, vault, name, bytes) => {
      files.set(`${file}/${vault}/${name}`, bytes);
      return Promise.resolve(true);
    },
    remove: (file, vault, name) => Promise.resolve(files.delete(`${file}/${vault}/${name}`)),
  };
}

/**
 * Collects garbage when the runtime was started with `--expose-gc`.
 */
function collect(): void {
  const collector: unknown = Reflect.get(globalThis, "gc");
  if (typeof collector === "function") Reflect.apply(collector, globalThis, []);
}

/**
 * The bytes the run holds: its heap and the buffers outside it, as the worker's measure counts.
 */
function heldBytes(): number {
  const { heapUsed, external } = Deno.memoryUsage();
  return heapUsed + external;
}

/**
 * Holds a dataset of `rows` rows of `columns` cells as `asset`'s entries, sent as the content
 * actor sends a document read whole: the first message replaces, the rest add.
 */
async function holdDataset(
  content: ContentSearch,
  asset: string,
  rows: number,
  columns: number,
  seed: number,
): Promise<void> {
  const random = seededRandom(seed);
  const corpus = searchCorpus(1, seed, VOCABULARY);
  const words = (corpus[0]?.text ?? "budget").split(" ");
  for (let start = 0; start < rows; start += MAX_SEARCH_CONTENT_ENTRIES) {
    const set = Array.from(
      { length: Math.min(MAX_SEARCH_CONTENT_ENTRIES, rows - start) },
      (_, at) => ({
        key: `r${start + at}`,
        text: Array.from({ length: columns }, () => pick(words, random, "word")).join("\t"),
      }),
    );
    const request: SearchContentRequest = {
      type: "search.content",
      id: 1,
      vault: VAULT,
      asset,
      version: `v${seed}`,
      replace: start === 0,
      set,
      removed: [],
    };
    await content.apply(request);
  }
}

/**
 * Times each keystroke against the board index and the held datasets together.
 */
function typeQueries(
  index: SearchIndex,
  content: ContentSearch,
  assets: readonly string[],
): number[] {
  const times: number[] = [];
  for (let round = 0; round < 3; round++) {
    for (const { query } of keystrokesOf()) {
      const start = performance.now();
      index.search(query);
      content.search(query, assets, 20);
      times.push(performance.now() - start);
    }
  }
  return times.sort((left, right) => left - right);
}

/**
 * The cold check of `documents` assets' versions, from a versions file saved by another run.
 */
async function walk(documents: number): Promise<number> {
  // One run saves the versions of every document, as a session before this one did.
  const files = memoryFiles();
  const writer = new ContentSearch(files, 60_000);
  for (let at = 0; at < documents; at++) {
    await writer.apply({
      type: "search.content",
      id: 1,
      vault: VAULT,
      asset: assetId(at),
      version: `chunks.${at}`,
      replace: true,
      set: [],
      removed: [],
    });
  }
  await Promise.all(writer.saveAll());
  writer.close();
  // A cold start asks about every document, one in ten of them changed since.
  const reader = new ContentSearch(files, 60_000);
  const asked = Array.from({ length: documents }, (_, at) => ({
    asset: assetId(at),
    version: at % 10 === 0 ? "changed" : `chunks.${at}`,
  }));
  const start = performance.now();
  const stale = await reader.stale(VAULT, asked);
  const elapsed = performance.now() - start;
  reader.close();
  if (stale.length !== documents / 10) {
    throw new InvalidOperationError({ message: "the walk read the wrong versions" });
  }
  return elapsed;
}

/**
 * Measures `count` blocks beside ten 10,000-row datasets, the memory of ten 50,000 by 20
 * datasets, and the walk of 5,000 documents.
 */
export async function run(count: number): Promise<ContentSearchResult> {
  // The board index and ten datasets beside it, each keystroke asking both.
  const index = new SearchIndex();
  for (const block of searchCorpus(count, 7, VOCABULARY)) index.set(block);
  const content = new ContentSearch(memoryFiles(), 60_000);
  const assets = Array.from({ length: 10 }, (_, at) => assetId(at));
  for (const [at, asset] of assets.entries()) await holdDataset(content, asset, 10_000, 10, at + 1);
  typeQueries(index, content, assets);
  const times = typeQueries(index, content, assets);
  content.close();
  // Ten large datasets held at once, measured after the garbage of the first part is gone.
  collect();
  const before = heldBytes();
  const large = new ContentSearch(memoryFiles(), 60_000);
  const largeAssets = Array.from({ length: 10 }, (_, at) => assetId(100 + at));
  for (const [at, asset] of largeAssets.entries()) {
    await holdDataset(large, asset, 50_000, 20, 100 + at);
  }
  collect();
  const datasetMemoryMb = (heldBytes() - before) / 1_048_576;
  if (large.held.length !== 10) {
    throw new InvalidOperationError({ message: "the large datasets were not all held" });
  }
  large.close();
  const walkMs = await walk(5_000);
  return {
    blocks: index.size,
    datasets: assets.length,
    rows: 10_000,
    queries: times.length,
    queryP50Ms: roundToTenth(percentile(times, 50)),
    queryP95Ms: roundToTenth(percentile(times, 95)),
    datasetMemoryMb: roundToTenth(datasetMemoryMb),
    walkDocuments: 5_000,
    walkMs: roundToTenth(walkMs),
  };
}

/**
 * A line per budget `result` misses.
 */
export function checkBudget(file: unknown, result: ContentSearchResult): string[] {
  return missedBudgets(file, [
    { id: "search.query.100k.mid", value: result.queryP95Ms, unmeasured: "no query was timed" },
    {
      id: "search.dataset.memory",
      value: result.datasetMemoryMb,
      unmeasured: "no memory was measured",
    },
    { id: "vault.walk.5k-docs", value: result.walkMs, unmeasured: "no walk was timed" },
  ]);
}

if (import.meta.main) {
  const blocks = Number(Deno.args[0] ?? "100000");
  const count = Number.isInteger(blocks) && blocks > 0 ? blocks : 100_000;
  const result = await run(count);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
