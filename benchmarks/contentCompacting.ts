/**
 * @module
 * The content benchmark's compaction scenario (#1661, ADR-0414 §6): bucketed datasets of 200,000
 * and 1,000,000 cells (the most one content document holds; 50,000 by 100 is five such shards),
 * written by 15 writers, compacted as the compaction worker would, each run in a process of its
 * own that imports the document's files, writes the snapshot and exits. Two states of the disk are
 * measured: the usual one, the last snapshot and the chunks written since, by every route; and a
 * document's first compaction, its whole history in chunks, by the route ADR-0414 chooses.
 */
import type { Random } from "./contentData.ts";
import { buildDataset, type DatasetShape, writeEdits } from "./contentDataset.ts";
import {
  chosenRoute,
  COMPACTION_HEAP_MEGABYTES,
  COMPACTION_ROUTES,
  type CompactionRoute,
  type RouteResult,
} from "./contentCompaction.ts";
import { runInChild, valueOf } from "./contentChild.ts";

/**
 * The datasets compacted: the table of the other scenarios and the 1,000,000-cell cap.
 */
export const COMPACTED: readonly DatasetShape[] = [
  { rows: 10_000, columns: 20, writers: 15, edits: 3000 },
  { rows: 10_000, columns: 100, writers: 15, edits: 3000 },
];

/**
 * A document's files on disk: as usual (its last snapshot and the chunks since), and before its
 * first compaction (its whole history as chunks).
 */
interface DatasetFiles {
  readonly operations: number;
  readonly usual: readonly Uint8Array[];
  readonly first: readonly Uint8Array[];
}

/**
 * Builds a dataset and its files: the rows, a snapshot of them, then the edits as the chunk since.
 */
export function datasetFiles(shape: DatasetShape, random: Random): DatasetFiles {
  const document = buildDataset({ ...shape, edits: 0 }, random);
  const snapshot = document.export({ mode: "snapshot" });
  const version = document.oplogVersion();
  writeEdits(document, shape, random);
  const chunk = document.export({ mode: "update", from: version });
  const whole = document.export({ mode: "update" });
  const operations = document.opCount();
  document.free();
  return { operations, usual: [snapshot, chunk], first: [whole] };
}

/**
 * One route's outcome for one document's files, from its own process.
 */
async function compactInChild(
  files: readonly Uint8Array[],
  route: CompactionRoute,
): Promise<RouteResult> {
  const outcome = await runInChild("compact", files, {
    argument: route,
    heapMegabytes: COMPACTION_HEAP_MEGABYTES,
  });
  // A process that stopped (out of memory, say) is a route that did not finish, not a failed run.
  if (!outcome.ok) {
    const missing = Number.NaN;
    return {
      route,
      completed: false,
      peakBytes: missing,
      milliseconds: missing,
      snapshotBytes: missing,
      digest: "",
      reason: outcome.reason,
    };
  }
  return {
    route,
    completed: true,
    peakBytes: valueOf(outcome.report, "peakBytes"),
    milliseconds: valueOf(outcome.report, "milliseconds"),
    snapshotBytes: valueOf(outcome.report, "snapshotBytes"),
    digest: outcome.report.digest,
    reason: "",
  };
}

/**
 * One dataset's compactions: every route over the usual files, and the chosen route over a first
 * compaction's.
 */
export interface CompactionResult {
  readonly shape: DatasetShape;
  readonly operations: number;
  readonly chosen: CompactionRoute;
  readonly usual: readonly RouteResult[];
  readonly first: RouteResult;
}

/**
 * Compacts each dataset of `COMPACTED`, every run in a process of its own.
 */
export async function measureCompaction(random: Random): Promise<CompactionResult[]> {
  const results: CompactionResult[] = [];
  for (const shape of COMPACTED) {
    const files = datasetFiles(shape, random);
    const chosen = chosenRoute(files.operations);
    const usual: RouteResult[] = [];
    for (const route of COMPACTION_ROUTES) usual.push(await compactInChild(files.usual, route));
    const first = await compactInChild(files.first, chosen);
    results.push({ shape, operations: files.operations, chosen, usual, first });
  }
  return results;
}

/**
 * Bytes as megabytes of 2^20 bytes, and a value, to two places.
 */
const megabytes = (bytes: number) => Math.round((bytes / 2 ** 20) * 100) / 100;
const hundredths = (value: number) => Math.round(value * 100) / 100;

/**
 * One row of the compaction table.
 */
export interface CompactionRow {
  readonly dataset: string;
  readonly operations: number;
  readonly files: string;
  readonly route: CompactionRoute;
  readonly chosen: string;
  readonly seconds: number;
  readonly peakMB: number;
  readonly snapshotMB: number;
  readonly sameBytesAsJson: string;
  readonly reason: string;
}

/**
 * The rows of the compaction table: each route over the usual files, then the first compaction.
 */
export function compactionRows(results: readonly CompactionResult[]): CompactionRow[] {
  return results.flatMap(({ shape, operations, chosen, usual, first }) => {
    const json = usual.find((result) => result.route === "json");
    const row = (files: string, result: RouteResult): CompactionRow => ({
      dataset: `${shape.rows}x${shape.columns}`,
      operations,
      files,
      route: result.route,
      chosen: result.route === chosen ? "yes" : "",
      seconds: hundredths(result.milliseconds / 1000),
      peakMB: megabytes(result.peakBytes),
      snapshotMB: megabytes(result.snapshotBytes),
      sameBytesAsJson: json?.completed && result.completed && files === "snapshot and chunk"
        ? String(json.digest === result.digest)
        : "",
      reason: result.reason,
    });
    return [
      ...usual.map((result) => row("snapshot and chunk", result)),
      row("whole history", first),
    ];
  });
}

/**
 * The milliseconds of the chosen route at the 1,000,000-cell document (`content.compact.1m-cells`),
 * over the usual files and over a first compaction's; NaN when it did not run or finish.
 */
export function compactionFigures(
  results: readonly CompactionResult[],
): { readonly usualMs: number; readonly firstMs: number } {
  const million = results.find(({ shape }) => shape.rows * shape.columns === 1_000_000);
  if (million === undefined) return { usualMs: Number.NaN, firstMs: Number.NaN };
  const usual = million.usual.find((result) => result.route === million.chosen);
  const finished = (result: RouteResult | undefined) =>
    result?.completed === true ? Math.round(result.milliseconds) : Number.NaN;
  return { usualMs: finished(usual), firstMs: finished(million.first) };
}
