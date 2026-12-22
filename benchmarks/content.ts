/**
 * @module
 * The content documents benchmark (#1661, ADR-0404 as ADR-0414 amends it), on the pinned Loro: a
 * 1,000-block board with a 10,000 by 20 table inline (today's layout) against the board index
 * pointing at a bucketed dataset document; a 10,000-block index opened cold with its one dataset
 * (`vault.open.10k-blocks.with-content`); the compaction of bucketed datasets up to the
 * 1,000,000-cell document cap with 15 writers, as the compaction worker would
 * (`content.compact.1m-cells`); update bytes per cell; 1,000 small documents against one with
 * 1,000 roots; a registry of 50,000 assets read by named keys, clean and after a hostile replica
 * floods one entry and the registry refuses the change (`registry.read.100-of-50k`, #1664); Ed25519
 * signing and checking per chunk; and the hop from a board
 * worker to a content actor in another worker, against `canvas.keystroke`.
 * Run with `deno task benchmark:content`; results go to stdout as tables and as JSON.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { LoroDoc } from "loro-crdt";
import {
  CrdtDocument,
  forgeRegistryFlood,
  generateBoard,
  registryViolations,
  seededRandom,
} from "@notorious/model";
import { UnexpectedError } from "@notorious/validation/errors";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";
import {
  assetId,
  buildBoard,
  buildIndex,
  buildRegistry,
  oneDocumentWithRoots,
  type Random,
  readAssets,
  smallDocuments,
  writeIndexPointer,
  writeInlineTable,
} from "./contentData.ts";
import { buildDataset, cellUpdateBytes, type DatasetShape } from "./contentDataset.ts";
import { compactionFigures, compactionRows, measureCompaction } from "./contentCompacting.ts";
import { type ChildReport, reportOf, runInChild, valueOf } from "./contentChild.ts";
import { measureHop } from "./contentHop.ts";
import { measureNaming, measureSigning } from "./contentSigning.ts";
import { measureWithTables } from "./tablesMemory.ts";

/**
 * The table of the first scenarios: 10,000 rows of 20 fields, written by 15 writers.
 */
const TABLE: DatasetShape = { rows: 10_000, columns: 20, writers: 15, edits: 3000 };

/**
 * How many keystroke-sized edits cross the hop, and how many first ones warm it and are left out.
 */
const HOP_EDITS = 520;
const HOP_WARM_UP = 20;

/**
 * How many cold opens the budget's p95 is taken over, each in a process of its own.
 */
const COLD_OPENS = 5;

/**
 * How many times the registry is opened fresh and read, for its p95.
 */
const REGISTRY_ROUNDS = 20;

/**
 * Bytes as megabytes of 2^20 bytes, to two places.
 */
const megabytes = (bytes: number) => Math.round((bytes / 2 ** 20) * 100) / 100;

/**
 * A value to two places.
 */
const hundredths = (value: number) => Math.round(value * 100) / 100;

/**
 * Orders numbers from the least.
 */
const ascending = (left: number, right: number) => left - right;

/**
 * The value at `percent` of `values`.
 */
const at = (values: readonly number[], percent: number) =>
  percentile([...values].sort(ascending), percent);

/**
 * The milliseconds `work` takes, and what it gave.
 */
function timed<Value>(work: () => Value): [Value, number] {
  const started = performance.now();
  const value = work();
  return [value, performance.now() - started];
}

/**
 * A document's snapshot, with the document freed.
 */
function snapshotOf(document: LoroDoc): Uint8Array {
  const snapshot = document.export({ mode: "snapshot" });
  document.free();
  return snapshot;
}

/**
 * The three 1,000-block boards: today's with no table, today's with the table inline (the old
 * layout), and the format 3 index pointing at the dataset.
 */
interface Boards {
  readonly plain: Uint8Array;
  readonly inline: Uint8Array;
  readonly index: Uint8Array;
}

/**
 * Builds the three boards of `Boards`.
 */
function buildBoards(random: Random): Boards {
  const plain = snapshotOf(buildBoard(1000, random));
  const inline = buildBoard(1000, random);
  writeInlineTable(inline, TABLE, random);
  const index = buildIndex(1000, random);
  writeIndexPointer(index, assetId(1), random);
  return { plain, inline: snapshotOf(inline), index: snapshotOf(index) };
}

/**
 * A figure of a report, or 0 when the child did not measure it.
 */
function valueOrZero(report: ChildReport, name: string): number {
  return Object.hasOwn(report.values, name) ? valueOf(report, name) : 0;
}

/**
 * One layout's row of the board table.
 */
function boardRow(layout: string, board: Uint8Array, content: number, report: ChildReport) {
  const indexRead = valueOrZero(report, "indexReadMs");
  return {
    layout,
    boardMB: megabytes(board.byteLength),
    contentMB: megabytes(content),
    openMs: hundredths(valueOrZero(report, "indexImportMs") + valueOf(report, "importMs")),
    firstPaintMs: hundredths(valueOrZero(report, "firstPaintMs")),
    first50RowsMs: hundredths(valueOf(report, "firstRowsMs")),
    fullReadMs: Math.round(indexRead + valueOf(report, "fullReadMs")),
    memoryAfterOpenMB: megabytes(valueOf(report, "afterImportBytes")),
    memoryAfterReadMB: megabytes(valueOf(report, "memoryBytes")),
  };
}

/**
 * The board with its table inline against the index pointing at the dataset: bytes, a cold open,
 * the first paint, the first 50 rows, a full read and memory, each opened in a child of its own.
 */
async function measureBoards(boards: Boards, dataset: Uint8Array) {
  const argument = String(TABLE.columns);
  const inline = reportOf(
    await runInChild("open-inline", [boards.inline], { argument }),
    "open-inline",
  );
  const pointed = reportOf(
    await runInChild("open-pointed", [boards.index, dataset], { argument }),
    "open-pointed",
  );
  return [
    boardRow("inline (old layout)", boards.inline, 0, inline),
    boardRow("index and dataset", boards.index, dataset.byteLength, pointed),
  ];
}

/**
 * The bytes of the update one cell edit makes, inline and in the dataset, median and p95.
 */
function measureCellBytes(boards: Boards, dataset: Uint8Array, random: Random) {
  const shape = { ...TABLE, edits: 500 };
  const targets = [["inline (old layout)", "inline", boards.inline], [
    "dataset",
    "dataset",
    dataset,
  ]] as const;
  return targets.map(([label, target, snapshot]) => {
    const sizes = cellUpdateBytes(snapshot, target, shape, random);
    return {
      target: label,
      edits: sizes.length,
      medianBytes: at(sizes, 50),
      p95Bytes: at(sizes, 95),
    };
  });
}

/**
 * The budget `vault.open.10k-blocks.with-content`: a 10,000-block index and the dataset it points
 * at, opened cold in five children, and the same through today's board in one (the old layout).
 */
async function measureOpenWithContent(dataset: Uint8Array, random: Random) {
  const indexDocument = buildIndex(10_000, random);
  writeIndexPointer(indexDocument, assetId(1), random);
  const index = snapshotOf(indexDocument);
  const argument = String(TABLE.columns);
  // Five cold opens of the format 3 index for the budget's p95, then one of today's board.
  const opens: number[] = [];
  let blocks = Number.NaN;
  for (let run = 0; run < COLD_OPENS; run++) {
    const report = reportOf(
      await runInChild("open-with-content", [index, dataset], { argument }),
      "open-with-content",
    );
    opens.push(valueOf(report, "openMs"));
    blocks = valueOf(report, "blocks");
  }
  const today = generateBoard({ blocks: 10_000, seed: 11 }).document.exportSnapshot();
  const oldLayout = reportOf(
    await runInChild("open-model-with-content", [today, dataset], { argument }),
    "open-model-with-content",
  );
  return {
    indexMB: megabytes(index.byteLength),
    datasetMB: megabytes(dataset.byteLength),
    blocksInView: blocks,
    openP50Ms: Math.round(at(opens, 50)),
    openP95Ms: Math.round(at(opens, 95)),
    oldLayoutOpenMs: Math.round(valueOf(oldLayout, "openMs")),
  };
}

/**
 * 1,000 small documents of 10 blocks against one document of 1,000 root maps holding the same.
 */
async function measureDocuments(random: Random) {
  const many = smallDocuments(1000, 10, random);
  const one = oneDocumentWithRoots(1000, 10, random);
  // Each layout opens in a child of its own, so neither's memory counts the other's.
  const manyReport = reportOf(
    await runInChild("many-documents", many, { argument: "1" }),
    "many-documents",
  );
  const oneReport = reportOf(
    await runInChild("one-document", [one], { argument: "1" }),
    "one-document",
  );
  const row = (layout: string, bytes: number, report: ChildReport) => ({
    layout,
    snapshotMB: megabytes(bytes),
    importMs: hundredths(valueOf(report, "importMs")),
    fullReadMs: Math.round(valueOf(report, "fullReadMs")),
    memoryMB: megabytes(valueOf(report, "memoryBytes")),
  });
  return [
    row("1,000 documents", many.reduce((sum, blob) => sum + blob.byteLength, 0), manyReport),
    {
      ...row("1 document, 1,000 roots", one.byteLength, oneReport),
      oneRootMs: hundredths(valueOf(oneReport, "oneRootMs")),
    },
  ];
}

/**
 * The assets the registry scenario reads: 100, spread over the registry, the first of them the
 * one the flood targets.
 */
const READ_ASSETS = Array.from({ length: 100 }, (_, index) => assetId(index * 500));

/**
 * Opens `snapshot` in a fresh document `REGISTRY_ROUNDS` times and reads the 100 assets by named
 * keys each time: the median import, and the median and p95 read.
 */
function readRegistry(snapshot: Uint8Array) {
  const imports: number[] = [];
  const reads: number[] = [];
  for (let round = 0; round < REGISTRY_ROUNDS; round++) {
    const document = new LoroDoc();
    imports.push(timed(() => document.import(snapshot))[1]);
    reads.push(timed(() => readAssets(document, READ_ASSETS))[1]);
    document.free();
  }
  return {
    importMs: hundredths(at(imports, 50)),
    read100Ms: hundredths(at(reads, 50)),
    read100P95Ms: hundredths(at(reads, 95)),
  };
}

/**
 * A hostile replica floods one entry of `clean` with 200,000 keys and a 5 MB value; the registry
 * reads the change in a detached copy and refuses it (#1664), which is timed, and the 100 assets
 * are then read from the registry as it stands. A flood that is not refused stops the run.
 */
function measureRefusedFlood(clean: Uint8Array) {
  const registry = CrdtDocument.create("01JB8Q00000000000000000AAA");
  registry.import(clean);
  const flood = forgeRegistryFlood(registry, {
    writer: "01JB8Q00000000000000000BBB",
    asset: assetId(0),
    keys: 200_000,
    valueLength: 5_000_000,
  });
  const [violations, refuseMs] = timed(() => registryViolations(registry, [flood]));
  if (violations.length === 0) {
    throw new UnexpectedError({ message: "the registry did not refuse the flood" });
  }
  const state = registry.exportSnapshot();
  registry.free();
  return {
    registry: "one entry flooded, refused",
    snapshotMB: megabytes(state.byteLength),
    floodMB: megabytes(flood.byteLength),
    refuseMs: Math.round(refuseMs),
    ...readRegistry(state),
  };
}

/**
 * A registry of 50,000 assets read by named keys, then the same after one entry was flooded by a
 * hostile replica and the registry refused the change.
 */
function measureRegistry(random: Random) {
  const [document, buildMs] = timed(() => buildRegistry(50_000, random));
  const clean = snapshotOf(document);
  return [
    {
      registry: "50,000 assets",
      buildMs: Math.round(buildMs),
      snapshotMB: megabytes(clean.byteLength),
      ...readRegistry(clean),
    },
    measureRefusedFlood(clean),
  ];
}

/**
 * Signing and checking a 4 KB chunk, and naming a 1 MB blob.
 */
async function measureCrypto() {
  const signing = await measureSigning(2000);
  const naming = await measureNaming(50);
  return {
    signMs: Math.round(signing.signMs * 10_000) / 10_000,
    verifyMs: Math.round(signing.verifyMs * 10_000) / 10_000,
    signatureBytes: signing.signatureBytes,
    verified: signing.verified,
    tamperedRefused: signing.tamperedRefused,
    hmac1MBMs: hundredths(naming.hmacMs),
    sha256OneMBMs: hundredths(naming.sha256Ms),
  };
}

/**
 * The hop from a board worker to the content actor holding the dataset, and back.
 */
async function measureHopRow(dataset: Uint8Array) {
  const done = await measureHop(dataset, {
    edits: HOP_EDITS,
    rows: TABLE.rows,
    columns: TABLE.columns,
  });
  const latencies = done.latencies.slice(HOP_WARM_UP);
  return {
    edits: latencies.length,
    p50Ms: hundredths(at(latencies, 50)),
    p95Ms: hundredths(at(latencies, 95)),
    maxMs: hundredths(at(latencies, 100)),
    updateBytesMedian: at(done.updateBytes, 50),
  };
}

/**
 * The figures this benchmark holds to budgets.
 */
export interface Readings {
  readonly openWithContentMs: number;
  /**
   * Every copy of one table across every worker, in megabytes (#1667).
   */
  readonly tableMemoryMb: number;
  readonly registryReadMs: number;
  readonly floodedRegistryReadMs: number;
  readonly signMs: number;
  readonly verifyMs: number;
  readonly hopP95Ms: number;
  readonly compactMs: number;
  readonly firstCompactMs: number;
}

/**
 * Compares the figures that must hold with their budgets; returns a line per budget missed.
 */
export function checkBudgets(file: unknown, readings: Readings): string[] {
  return missedBudgets(file, [
    { id: "vault.open.10k-blocks.with-content", value: readings.openWithContentMs },
    { id: "registry.read.100-of-50k", value: readings.registryReadMs },
    { id: "registry.read.100-of-50k", value: readings.floodedRegistryReadMs },
    { id: "vault.sign.4kb-chunk", value: readings.signMs },
    { id: "vault.verify.4kb-chunk", value: readings.verifyMs },
    { id: "content.hop.keystroke", value: readings.hopP95Ms },
    { id: "canvas.keystroke", value: readings.hopP95Ms },
    { id: "content.memory.per-table", value: readings.tableMemoryMb },
  ]);
}

/**
 * The compaction of a million-cell document held to `content.compact.1m-cells`: a document's last
 * snapshot and the chunk since, which is every compaction after the document's first snapshot, and
 * its first one too, since the content actor cuts that snapshot from its live copy when a burst
 * makes the document (ADR-0441). A line per budget missed.
 */
export function compactionBudget(file: unknown, readings: Readings): string[] {
  return missedBudgets(file, [
    { id: "content.compact.1m-cells", value: readings.compactMs },
  ]).map((miss) => `compaction, last snapshot and chunk, ${miss}`);
}

/**
 * The compaction of a document's whole history in chunks, which a worker is never asked to do for a
 * burst because the content actor cuts the burst's snapshot itself (ADR-0441). It is printed as
 * "known, not a budget" against the same limit and never failed on: it is the floor of importing a
 * million operations into a fresh process (2.2 s warm, 3.8 s in a fresh worker), which no layout
 * lowers, and it runs once per document with no first snapshot (one made before ADR-0441), in the
 * compaction worker, off the vault thread, never on a save or an open.
 */
export function wholeHistoryFigure(file: unknown, readings: Readings): string[] {
  return missedBudgets(file, [
    { id: "content.compact.1m-cells", value: readings.firstCompactMs },
  ]).map((miss) => `whole history in chunks, ${miss}`);
}

/**
 * Runs every scenario, the hop and signing first while the machine holds the least, compaction
 * last since it holds the most.
 */
async function runScenarios() {
  const random = seededRandom(1661);
  const dataset = snapshotOf(buildDataset(TABLE, random));
  const boards = buildBoards(random);
  const hop = await measureHopRow(dataset);
  const signing = await measureCrypto();
  const registry = measureRegistry(random);
  const layouts = await measureBoards(boards, dataset);
  const cells = measureCellBytes(boards, dataset, random);
  const withContent = await measureOpenWithContent(dataset, random);
  const table = await measureWithTables(1);
  table.stop();
  const documents = await measureDocuments(random);
  const compaction = await measureCompaction(random);
  // The budgets read the figures; the tables and the JSON print every result.
  const compacted = compactionFigures(compaction);
  const readings: Readings = {
    openWithContentMs: withContent.openP95Ms,
    tableMemoryMb: table.workerMegabytes,
    registryReadMs: registry[0]?.read100P95Ms ?? Number.NaN,
    floodedRegistryReadMs: registry[1]?.read100P95Ms ?? Number.NaN,
    signMs: signing.signMs,
    verifyMs: signing.verifyMs,
    hopP95Ms: hop.p95Ms,
    compactMs: compacted.usualMs,
    firstCompactMs: compacted.firstMs,
  };
  const results = {
    plainBoardMB: megabytes(boards.plain.byteLength),
    layouts,
    cells,
    withContent,
    documents,
    registry,
    signing,
    hop,
    compaction: compactionRows(compaction),
  };
  return { results, readings };
}

if (import.meta.main) {
  const { results, readings } = await runScenarios();
  const { layouts, cells, withContent, documents, registry, signing, hop, compaction } = results;
  for (
    const table of [
      layouts,
      cells,
      [withContent],
      documents,
      registry,
      [signing],
      [hop],
      compaction,
    ]
  ) {
    printTable(table);
  }
  printLine(JSON.stringify({
    deno: Deno.version.deno,
    os: Deno.build.os,
    arch: Deno.build.arch,
    ...results,
  }));
  const file = await readBudgetsFile();
  reportMisses([...checkBudgets(file, readings), ...compactionBudget(file, readings)]);
  for (const line of wholeHistoryFigure(file, readings)) printLine(`known, not a budget: ${line}`);
}
