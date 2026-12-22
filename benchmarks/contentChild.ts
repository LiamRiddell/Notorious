/**
 * @module
 * The content benchmark's child processes (#1661). Loro's memory never shrinks once grown, so a
 * reading taken after building a document says nothing of opening one: each opening, reading and
 * compaction runs in a process of its own, handed the snapshots it opens on its standard input
 * and printing what it measured as one line of JSON. The parent side is `runInChild`; run as the
 * main module, this file is the child.
 */
// A board's index holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { fromFileUrl } from "@std/path";
import { LoroDoc } from "loro-crdt";
import { Board, CrdtDocument } from "@notorious/model";
import {
  check,
  checkJson,
  dictionary,
  type Infer,
  number,
  object,
  oneOf,
  text,
} from "@notorious/validation";
import { ArgumentError, FormatError, IOError } from "@notorious/validation/errors";
import { printLine } from "../tools/terminal.ts";
import { firstPaint, inlineFirstRows, MIDDLE_VIEW } from "./contentData.ts";
import { firstRows } from "./contentDataset.ts";
import {
  COMPACTION_ROUTES,
  type CompactionRoute,
  compactThroughBinary,
  compactThroughJson,
  compactThroughSlices,
  compactThroughSnapshot,
  digestOf,
} from "./contentCompaction.ts";

/**
 * What a child can be asked to do.
 */
export const CHILD_TASKS = [
  "open-inline",
  "open-pointed",
  "open-with-content",
  "open-model-with-content",
  "compact",
  "many-documents",
  "one-document",
] as const;

/**
 * One task of a child.
 */
export type ChildTask = typeof CHILD_TASKS[number];

/**
 * How many rows a view draws first.
 */
export const FIRST_ROWS = 50;

/**
 * The most blobs one frame may hold, and the most bytes, so a damaged frame is refused before
 * anything is allocated for it.
 */
const MAX_FRAMED_BLOBS = 100_000;
const MAX_FRAMED_BYTES = 2 ** 31;

/**
 * Packs `blobs` into one buffer: their count, each one's length (four bytes each, little-endian)
 * and then their bytes in order.
 */
export function frameBlobs(blobs: readonly Uint8Array[]): Uint8Array {
  const total = blobs.reduce((sum, blob) => sum + blob.byteLength, 4 + 4 * blobs.length);
  if (blobs.length > MAX_FRAMED_BLOBS || total > MAX_FRAMED_BYTES) {
    throw new ArgumentError({ message: "too much to frame", context: { blobs: blobs.length } });
  }
  const framed = new Uint8Array(total);
  const view = new DataView(framed.buffer);
  view.setUint32(0, blobs.length, true);
  let at = 4 + 4 * blobs.length;
  blobs.forEach((blob, index) => {
    view.setUint32(4 + 4 * index, blob.byteLength, true);
    framed.set(blob, at);
    at += blob.byteLength;
  });
  return framed;
}

/**
 * Reads back what `frameBlobs` packed; refuses a frame whose count or lengths do not fit it.
 */
export function unframeBlobs(framed: Uint8Array): Uint8Array[] {
  const view = new DataView(framed.buffer, framed.byteOffset, framed.byteLength);
  if (framed.byteLength < 4) throw new FormatError({ message: "a frame holds its count first" });
  const count = view.getUint32(0, true);
  if (count > MAX_FRAMED_BLOBS || 4 + 4 * count > framed.byteLength) {
    throw new FormatError({ message: "a frame's count does not fit it", context: { count } });
  }
  const blobs: Uint8Array[] = [];
  let at = 4 + 4 * count;
  for (let index = 0; index < count; index++) {
    const length = view.getUint32(4 + 4 * index, true);
    if (at + length > framed.byteLength) {
      throw new FormatError({ message: "a framed blob runs past the frame", context: { index } });
    }
    blobs.push(framed.subarray(at, at + length));
    at += length;
  }
  if (at !== framed.byteLength) throw new FormatError({ message: "a frame has bytes left over" });
  return blobs;
}

/**
 * What a child prints: the figures it measured, by name, and the SHA-256 of what it wrote, or an
 * empty text.
 */
const CHILD_REPORT = object({
  values: dictionary(number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }), { max: 32 }),
  digest: text({ max: 64 }),
});

/**
 * A child's report, typed from `CHILD_REPORT`.
 */
export type ChildReport = Infer<typeof CHILD_REPORT>;

/**
 * How a child ended: its report, or why it gave none.
 */
export type ChildOutcome =
  | { readonly ok: true; readonly report: ChildReport }
  | { readonly ok: false; readonly reason: string };

/**
 * What a child is started with beyond its task: the route of a compaction, and a cap on its
 * JavaScript heap in megabytes, so a route that needs more stops there instead of taking the
 * machine's memory.
 */
export interface ChildOptions {
  readonly argument?: string;
  readonly heapMegabytes?: number;
}

/**
 * Why a child that printed no report stopped, in a few words.
 */
export function failureReason(code: number, standardError: string): string {
  if (/heap out of memory|heap limit/i.test(standardError)) return "out of JavaScript heap";
  if (/out of WASM memory|memory access out of bounds/i.test(standardError)) {
    return "out of WebAssembly memory";
  }
  return `exited with ${code}`;
}

/**
 * Runs `task` in a fresh process with `blobs` on its standard input, and reads its report.
 */
export async function runInChild(
  task: ChildTask,
  blobs: readonly Uint8Array[],
  options: ChildOptions = {},
): Promise<ChildOutcome> {
  const flags = ["--expose-gc"];
  if (options.heapMegabytes !== undefined) {
    flags.push(`--max-old-space-size=${options.heapMegabytes}`);
  }
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-read",
      `--v8-flags=${flags.join(",")}`,
      fromFileUrl(import.meta.url),
      task,
      ...(options.argument === undefined ? [] : [options.argument]),
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  // The snapshots go in on standard input; the report comes back as the last line printed.
  const writer = child.stdin.getWriter();
  await writer.write(frameBlobs(blobs));
  await writer.close();
  const output = await child.output();
  const printed = new TextDecoder().decode(output.stdout).trim();
  if (!output.success || printed === "") {
    return {
      ok: false,
      reason: failureReason(output.code, new TextDecoder().decode(output.stderr)),
    };
  }
  const result = checkJson(CHILD_REPORT, printed.split("\n").at(-1) ?? "", "child report");
  if (!result.ok) {
    throw new FormatError({ message: `${result.problem.path}: ${result.problem.message}` });
  }
  return { ok: true, report: result.value };
}

/**
 * The report of a child that had to succeed; one that did not is a failed run.
 */
export function reportOf(outcome: ChildOutcome, task: ChildTask): ChildReport {
  if (outcome.ok) return outcome.report;
  throw new IOError({ message: `the ${task} child failed: ${outcome.reason}` });
}

/**
 * The figure named `name` of a report, or NaN when the child measured none.
 */
export function valueOf(report: ChildReport, name: string): number {
  return Object.hasOwn(report.values, name) ? report.values[name] ?? Number.NaN : Number.NaN;
}

/**
 * Collects garbage twice when the child was started with `--expose-gc`, so a reading holds only
 * what is still in use.
 */
function collectGarbage(): void {
  const collector: unknown = Reflect.get(globalThis, "gc");
  if (typeof collector !== "function") return;
  Reflect.apply(collector, globalThis, []);
  Reflect.apply(collector, globalThis, []);
}

/**
 * The bytes this process holds, after collecting garbage.
 */
function residentBytes(): number {
  collectGarbage();
  return Deno.memoryUsage().rss;
}

/**
 * The milliseconds `work` takes, and what it gave.
 */
function timed<Value>(work: () => Value): [Value, number] {
  const started = performance.now();
  const value = work();
  return [value, performance.now() - started];
}

/**
 * The blob at `index`, which the parent always sends.
 */
function blobAt(blobs: readonly Uint8Array[], index: number): Uint8Array {
  const blob = blobs[index];
  if (blob === undefined) throw new ArgumentError({ message: `the child needs blob ${index}` });
  return blob;
}

/**
 * Opens a board holding its table inline, reads the table's first rows, then the whole board.
 */
function openInline(blobs: readonly Uint8Array[], columns: number): Record<string, number> {
  const before = residentBytes();
  const document = new LoroDoc();
  const [, importMs] = timed(() => document.import(blobAt(blobs, 0)));
  const afterImportBytes = residentBytes() - before;
  const [cells, firstRowsMs] = timed(() => inlineFirstRows(document, FIRST_ROWS, columns));
  const [, fullReadMs] = timed(() => document.toJSON());
  return {
    importMs,
    firstRowsMs,
    cells,
    fullReadMs,
    afterImportBytes,
    memoryBytes: residentBytes() - before,
  };
}

/**
 * Opens a board index and reads it whole, then opens the dataset it points at, reads its first
 * rows, then the whole dataset.
 */
function openPointed(blobs: readonly Uint8Array[], columns: number): Record<string, number> {
  const before = residentBytes();
  const index = new LoroDoc();
  const [, indexImportMs] = timed(() => index.import(blobAt(blobs, 0)));
  const [, firstPaintMs] = timed(() => firstPaint(index, MIDDLE_VIEW));
  const [, indexReadMs] = timed(() => index.toJSON());
  const dataset = new LoroDoc();
  const [, importMs] = timed(() => dataset.import(blobAt(blobs, 1)));
  const afterImportBytes = residentBytes() - before;
  const [cells, firstRowsMs] = timed(() => firstRows(dataset, FIRST_ROWS, columns));
  const afterFirstRowsBytes = residentBytes() - before;
  const [, fullReadMs] = timed(() => dataset.toJSON());
  return {
    indexImportMs,
    firstPaintMs,
    indexReadMs,
    importMs,
    firstRowsMs,
    cells,
    fullReadMs,
    afterImportBytes,
    afterFirstRowsBytes,
    memoryBytes: residentBytes() - before,
  };
}

/**
 * The budget `vault.open.10k-blocks.with-content`, cold, as ADR-0414 opens a board: the index
 * imported, its `boxes` read once and culled to the view, only the view's blocks read, and the one
 * dataset it points at imported with its first rows read through the row order's slice.
 */
function openWithContent(blobs: readonly Uint8Array[], columns: number): Record<string, number> {
  const started = performance.now();
  const index = new LoroDoc();
  index.import(blobAt(blobs, 0));
  const blocks = firstPaint(index, MIDDLE_VIEW);
  const dataset = new LoroDoc();
  dataset.import(blobAt(blobs, 1));
  const cells = firstRows(dataset, FIRST_ROWS, columns);
  return { openMs: performance.now() - started, blocks, cells };
}

/**
 * The same opening through today's board (the old layout): the index opened through the model
 * and every block read, as a board opens now, and the dataset's first rows.
 */
function openModelWithContent(
  blobs: readonly Uint8Array[],
  columns: number,
): Record<string, number> {
  const started = performance.now();
  const document = CrdtDocument.create();
  document.import(blobAt(blobs, 0));
  const blocks = Board.open(document).blocks().size;
  const dataset = new LoroDoc();
  dataset.import(blobAt(blobs, 1));
  const cells = firstRows(dataset, FIRST_ROWS, columns);
  return { openMs: performance.now() - started, blocks, cells };
}

/**
 * Opens many small documents, one each, and reads them all.
 */
function openMany(blobs: readonly Uint8Array[]): Record<string, number> {
  const before = residentBytes();
  const documents: LoroDoc[] = [];
  const [, importMs] = timed(() => {
    for (const blob of blobs) {
      const document = new LoroDoc();
      document.import(blob);
      documents.push(document);
    }
  });
  const [, fullReadMs] = timed(() => documents.forEach((document) => document.toJSON()));
  return {
    importMs,
    fullReadMs,
    documents: documents.length,
    memoryBytes: residentBytes() - before,
  };
}

/**
 * Opens one document of many root maps, reads one root, then all of them.
 */
function openOne(blobs: readonly Uint8Array[]): Record<string, number> {
  const before = residentBytes();
  const document = new LoroDoc();
  const [, importMs] = timed(() => document.import(blobAt(blobs, 0)));
  const [, oneRootMs] = timed(() => document.getMap("part500").toJSON());
  const [, fullReadMs] = timed(() => document.toJSON());
  return { importMs, oneRootMs, fullReadMs, memoryBytes: residentBytes() - before };
}

/**
 * Compacts the document whose files on disk are `blobs` (a snapshot or a whole update, then the
 * chunks after it) by `route`, as the compaction worker would: imported, written, then the process
 * exits. The time includes the import; the peak is over what the runtime held before it.
 */
async function compact(blobs: readonly Uint8Array[], route: CompactionRoute): Promise<ChildReport> {
  const before = residentBytes();
  let peak = 0;
  const sample = () => {
    peak = Math.max(peak, Deno.memoryUsage().rss - before);
  };
  const started = performance.now();
  let written: Uint8Array;
  if (route === "json") {
    written = compactThroughJson(blobs);
  } else if (route === "snapshot") {
    written = compactThroughSnapshot(blobs);
  } else {
    const source = new LoroDoc();
    for (const blob of blobs) source.import(blob);
    sample();
    if (route === "slices") written = compactThroughSlices(source, undefined, sample);
    else written = compactThroughBinary(source);
  }
  const milliseconds = performance.now() - started;
  sample();
  const digest = await digestOf(written);
  return { values: { milliseconds, peakBytes: peak, snapshotBytes: written.byteLength }, digest };
}

/**
 * Runs one task on the blobs from standard input and prints its report.
 */
async function childMain(commandLine: readonly string[]): Promise<void> {
  const [name = "", argument = ""] = commandLine;
  const task = check(oneOf(CHILD_TASKS), name);
  if (!task.ok) throw new ArgumentError({ message: "no such child task" });
  const blobs = unframeBlobs(new Uint8Array(await new Response(Deno.stdin.readable).arrayBuffer()));
  // Load the WebAssembly module before anything is measured.
  new LoroDoc().export({ mode: "snapshot" });
  let report: ChildReport;
  if (task.value === "compact") {
    const route = check(oneOf(COMPACTION_ROUTES), argument);
    if (!route.ok) throw new ArgumentError({ message: "no such compaction route" });
    report = await compact(blobs, route.value);
  } else {
    const columns = check(COLUMN_COUNT, Number(argument));
    if (!columns.ok) throw new ArgumentError({ message: "a column count must follow the task" });
    report = { values: runOpening(task.value, blobs, columns.value), digest: "" };
  }
  printLine(JSON.stringify(report));
}

/**
 * The column count an opening task is given.
 */
const COLUMN_COUNT = number({ min: 1, max: 10_000, whole: true });

/**
 * Runs one opening task.
 */
function runOpening(
  task: Exclude<ChildTask, "compact">,
  blobs: readonly Uint8Array[],
  columns: number,
): Record<string, number> {
  switch (task) {
    case "open-inline":
      return openInline(blobs, columns);
    case "open-pointed":
      return openPointed(blobs, columns);
    case "open-with-content":
      return openWithContent(blobs, columns);
    case "open-model-with-content":
      return openModelWithContent(blobs, columns);
    case "many-documents":
      return openMany(blobs);
    case "one-document":
      return openOne(blobs);
  }
}

if (import.meta.main) await childMain(Deno.args);
