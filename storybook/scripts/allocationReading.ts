/**
 * @module
 * The allocation row of the per-kind boards (#1819, rubric R13): how many bytes the page allocates
 * for each frame while a board's scenario runs, read from the browser's sampling heap profiler,
 * which counts the objects the collector has already freed as well as those still alive. The row
 * `canvas.allocations.per-frame` is report-only: it is printed beside the frame readings and is
 * never a budget, a limit or a gate, because the owner has not yet said what to hold it to (open
 * question 68). The profiler samples, so the bytes are an estimate that is steady from run to run
 * rather than an exact count. This module holds no import of the probe.
 */
import {
  ignoreExpected,
  InvalidOperationError,
  NotFoundError,
} from "../../packages/validation/errors.ts";
import type { ProtocolSession } from "./memoryProbe.ts";

/**
 * The name the row goes by in a report.
 */
export const ALLOCATION_ROW = "canvas.allocations.per-frame";

/**
 * Bytes between two samples of the heap profiler; small enough that a frame of a few kilobytes
 * is seen, large enough that sampling does not slow the page past reading.
 */
export const SAMPLING_INTERVAL_BYTES = 1_024;

/**
 * The most nodes of a profile's tree that are summed; a profile of any real run is far smaller,
 * and a hostile one cannot hold the probe.
 */
export const MOST_PROFILE_NODES = 1_000_000;

/**
 * The sum of every node's own size in a sampling heap profile (the profile's `head` tree), or
 * null when the value is not a profile or holds more nodes than MOST_PROFILE_NODES. The tree is
 * walked with a list, not by recursion, so a deep tree cannot overflow the stack.
 */
export function allocatedBytes(profile: unknown): number | null {
  if (typeof profile !== "object" || profile === null) return null;
  const head: unknown = Reflect.get(profile, "head");
  const pending: unknown[] = [head];
  let total = 0;
  let visited = 0;
  // An explicit walk of the list: a child that is undefined is no profile, never the end of it.
  while (pending.length > 0) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) return null;
    visited += 1;
    if (visited > MOST_PROFILE_NODES) return null;
    const size: unknown = Reflect.get(node, "selfSize");
    if (typeof size === "number" && Number.isFinite(size) && size > 0) total += size;
    const children: unknown = Reflect.get(node, "children");
    if (Array.isArray(children)) {
      // One by one: spreading a million children into a call would overflow the stack.
      for (const child of children) pending.push(child);
    }
  }
  return visited === 0 ? null : total;
}

/**
 * The report-only row: the bytes allocated for each frame over `frames` frames, the frames of the
 * profiled run itself. Sampling slows the page, so this is an estimate for that run, not for the
 * unsampled run the frame reading comes from. `counts` carries whether that run would count as a
 * reading (the same checks as the frame reading), so a row of a run that did not count says so.
 * Null when no profile was read or no frame was drawn, which is no reading and never a zero. The
 * row names itself report-only and holds no limit.
 */
export function allocationRow(
  bytes: number | null,
  frames: number,
  counts: boolean,
): Record<string, unknown> | null {
  if (bytes === null || !Number.isFinite(frames) || frames < 1) return null;
  return {
    id: ALLOCATION_ROW,
    reportOnly: true,
    counts,
    bytes,
    frames,
    bytesPerFrame: Math.round(bytes / frames),
  };
}

/**
 * Runs `scenario` under the sampling heap profiler, counting objects freed by either collector,
 * and answers the profile's bytes (null when the profiler gave none) beside what the scenario
 * answered. The profiler is stopped even when the scenario throws; when stopping it fails too,
 * the scenario's error is kept as the cause of the one thrown.
 */
export async function sampleAllocations(
  session: ProtocolSession,
  scenario: () => Promise<unknown>,
): Promise<{ readonly bytes: number | null; readonly result: unknown }> {
  await session.send("HeapProfiler.startSampling", {
    samplingInterval: SAMPLING_INTERVAL_BYTES,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  const ran = await settled(scenario());
  const stopped = await settled(session.send("HeapProfiler.stopSampling"));
  if (!ran.ok) {
    if (stopped.ok) throw ran.error;
    throw new InvalidOperationError({
      message: "the scenario failed and the heap profiler would not stop",
      cause: ran.error,
    });
  }
  if (!stopped.ok) throw stopped.error;
  const profile = typeof stopped.value === "object" && stopped.value !== null
    ? Reflect.get(stopped.value, "profile")
    : undefined;
  if (profile === undefined) {
    throw new InvalidOperationError({ message: "the heap profiler answered no profile" });
  }
  return { bytes: allocatedBytes(profile), result: ran.value };
}

/**
 * A promise's outcome as a value, so the one that failed first can be kept while another step
 * still runs. The error is handed back to the caller, which throws it.
 */
async function settled<Value>(
  promise: Promise<Value>,
): Promise<
  { readonly ok: true; readonly value: Value } | { readonly ok: false; readonly error: unknown }
> {
  return await promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

/**
 * Reads the allocation row without letting it fail the run: the row is report only, so a failure
 * the probe expects (a story that would not open, a profiler that gave no profile, a wait that ran
 * out) becomes a row with no bytes and the reason, and the frame readings already taken still
 * print and the exit code is unchanged. Anything else is a bug and is thrown on.
 */
export async function isolatedAllocations(
  read: () => Promise<Record<string, unknown> | null>,
  isTimeout: (error: unknown) => boolean = () => false,
): Promise<Record<string, unknown>> {
  try {
    return await read() ?? skippedRow("no frame was drawn or no profile was read");
  } catch (error) {
    if (!isTimeout(error)) ignoreExpected(error, InvalidOperationError, NotFoundError);
    return skippedRow(error instanceof Error ? error.message : "the allocation run failed");
  }
}

/**
 * The row of a run that gave no reading, with why.
 */
function skippedRow(reason: string): Record<string, unknown> {
  return { id: ALLOCATION_ROW, reportOnly: true, bytesPerFrame: null, skipped: reason };
}
