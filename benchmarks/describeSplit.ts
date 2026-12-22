/**
 * @module
 * Where the time of the page's `search.describe` goes (#1532, ADR-0501): from the timings of the
 * boards each describe read (`PageSearch.lastTimings`), the 95th percentile, over the boards, of
 * what the vault worker spent reading a history, what the search worker spent importing it, and
 * what the rest of the call took (the transfer and the wait behind the boards read first), the
 * 95th percentile, over the describes, of the imports added up (the search worker reads its boards
 * one after another, so that sum is what a describe waits for), the size of a history and how many
 * boards a describe read. A reading of the split decides whether a cache of what was described is
 * worth building.
 */
import type { DescribeTiming } from "../packages/core/src/pageSearch.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * The split of a run of describes, each figure in milliseconds unless it says otherwise.
 */
export interface DescribeSplit {
  /**
   * How many boards a describe read, on average.
   */
  readonly describeBoards: number;
  readonly describeHistoryP95Ms: number;
  readonly describeImportP95Ms: number;
  readonly describeImportSumP95Ms: number;
  readonly describeTransferP95Ms: number;
  readonly describeStateKbP95: number;
  /**
   * The share of the boards read that the search worker answered from the words it held (ADR-0501,
   * 0 to 1), and the 95th percentile of a describe whose every board it did so for (warm: no
   * history read or sent) and of one that had to read a history for any (cold).
   */
  readonly describeCachedShare: number;
  readonly describeWarmP95Ms: number;
  readonly describeColdP95Ms: number;
}

/**
 * The 95th percentile of `values`, NaN for none.
 */
function p95(values: readonly number[]): number {
  return roundToTenth(percentile([...values].sort((first, second) => first - second), 95));
}

/**
 * The split of `describes`, the timings of the boards each describe read.
 */
export function describeSplitOf(
  describes: readonly (readonly DescribeTiming[])[],
  times: readonly number[] = [],
): DescribeSplit {
  const boards = describes.flat();
  // A describe is warm when no board of it needed a history: the worker held every block asked.
  const warm = (describe: readonly DescribeTiming[]) =>
    describe.length > 0 && describe.every((board) => board.stateBytes === 0);
  const warmTimes = times.filter((_time, at) => warm(describes[at] ?? []));
  const coldTimes = times.filter((_time, at) => !warm(describes[at] ?? []));
  const counts = describes.map((describe) => describe.length);
  return {
    describeBoards: counts.length === 0
      ? Number.NaN
      : roundToTenth(counts.reduce((sum, count) => sum + count, 0) / counts.length),
    describeHistoryP95Ms: p95(boards.map((board) => board.historyMs)),
    describeImportP95Ms: p95(boards.map((board) => board.importMs)),
    describeImportSumP95Ms: p95(
      describes.map((describe) => describe.reduce((sum, board) => sum + board.importMs, 0)),
    ),
    describeTransferP95Ms: p95(boards.map((board) => board.transferMs)),
    describeStateKbP95: p95(boards.map((board) => board.stateBytes / 1024)),
    describeCachedShare: boards.length === 0 ? Number.NaN : roundToTenth(
      boards.filter((board) => board.stateBytes === 0).length / boards.length * 100,
    ) /
      100,
    describeWarmP95Ms: p95(warmTimes),
    describeColdP95Ms: p95(coldTimes),
  };
}

/**
 * A split with nothing measured, for a run that read no describe.
 */
export const NO_DESCRIBE_SPLIT: DescribeSplit = Object.freeze({
  describeBoards: Number.NaN,
  describeHistoryP95Ms: Number.NaN,
  describeImportP95Ms: Number.NaN,
  describeImportSumP95Ms: Number.NaN,
  describeTransferP95Ms: Number.NaN,
  describeStateKbP95: Number.NaN,
  describeCachedShare: Number.NaN,
  describeWarmP95Ms: Number.NaN,
  describeColdP95Ms: Number.NaN,
});
