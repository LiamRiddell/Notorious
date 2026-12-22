/**
 * @module
 * Frame statistics from the times `requestAnimationFrame` called back, for the performance
 * probe: the lowest frame rate over any one second (the measure of the canvas.pan-zoom.fps
 * budget in benchmarks/budgets.json), the 95th and 99th percentile frame times, and the
 * longest frame.
 * Pure, so the arithmetic is tested without a browser.
 */

/**
 * What a run of frames measured.
 */
export interface FrameStatistics {
  /**
   * How many frames were drawn.
   */
  readonly frames: number;
  /**
   * From the first frame to the last, in milliseconds.
   */
  readonly durationMs: number;
  /**
   * Frames per second over the whole run.
   */
  readonly meanFps: number;
  /**
   * The fewest frames drawn in any window of `windowMs`, as frames per second; over the whole
   * run when it is shorter than one window.
   */
  readonly lowestFps: number;
  /**
   * The 95th percentile of the time between frames, in milliseconds.
   */
  readonly p95FrameMs: number;
  /**
   * The 99th percentile of the time between frames, in milliseconds.
   */
  readonly p99FrameMs: number;
  /**
   * The longest time between two frames, in milliseconds.
   */
  readonly longestFrameMs: number;
}

/**
 * The window the lowest frame rate is counted over, in milliseconds.
 */
export const FPS_WINDOW_MS = 1_000;

/**
 * The most frame times read, so a hostile list cannot hold the probe up: ten minutes at 240 Hz.
 */
export const MAX_FRAMES = 144_000;

/**
 * The value at a percentile of sorted numbers, by the nearest rank; 0 when there are none.
 */
export function percentile(sorted: readonly number[], share: number): number {
  if (sorted.length === 0 || !Number.isFinite(share)) return 0;
  const clamped = Math.min(1, Math.max(0, share));
  const rank = Math.max(1, Math.ceil(clamped * sorted.length));
  return sorted[rank - 1] ?? 0;
}

/**
 * The frame times that can be measured: finite, in order, each after the one before.
 */
export function usableTimes(times: readonly unknown[]): number[] {
  const usable: number[] = [];
  for (const time of times.slice(0, MAX_FRAMES)) {
    if (typeof time !== "number" || !Number.isFinite(time)) continue;
    const last = usable.at(-1);
    if (last === undefined || time > last) usable.push(time);
  }
  return usable;
}

/**
 * The fewest frames in any window of `windowMs` starting at a frame, as frames per second.
 */
function lowestWindowFps(times: readonly number[], windowMs: number): number {
  const first = times[0];
  const last = times.at(-1);
  if (first === undefined || last === undefined) return 0;
  const duration = last - first;
  let lowest = Number.POSITIVE_INFINITY;
  let end = 0;
  // Two pointers: for each start frame, count the frames after it that fall inside the window.
  // Only whole windows count: one that runs past the last frame would count frames not drawn.
  for (let start = 0; start < times.length; start++) {
    // A thousandth of a millisecond of slack, so a frame on the window's edge is not lost to
    // rounding (sixty frames of 1000/60 ms add up to a hair over a second).
    const finish = (times[start] ?? last) + windowMs + 0.001;
    if (finish - 0.002 > last) break;
    while (end + 1 < times.length && (times[end + 1] ?? finish + 1) <= finish) {
      end++;
    }
    lowest = Math.min(lowest, end - start);
  }
  // A run with no whole window (shorter than one) is measured over itself.
  if (lowest === Number.POSITIVE_INFINITY) {
    return ((times.length - 1) / duration) * 1_000;
  }
  return (lowest / windowMs) * 1_000;
}

/**
 * The statistics of a run of frame times, or undefined when fewer than two frames can be
 * measured.
 */
export function frameStatistics(
  times: readonly unknown[],
  windowMs = FPS_WINDOW_MS,
): FrameStatistics | undefined {
  const usable = usableTimes(times);
  const first = usable[0];
  const last = usable.at(-1);
  if (usable.length < 2 || first === undefined || last === undefined) {
    return undefined;
  }
  const window = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : FPS_WINDOW_MS;
  // Each interval is a frame's time less the one before it, which is usable[index].
  const intervals = usable.slice(1).map((time, index) => time - (usable[index] ?? time));
  const sorted = [...intervals].sort((left, right) => left - right);
  const durationMs = last - first;
  return {
    frames: usable.length,
    durationMs: round(durationMs),
    meanFps: round((intervals.length / durationMs) * 1_000),
    lowestFps: round(lowestWindowFps(usable, window)),
    p95FrameMs: round(percentile(sorted, 0.95)),
    p99FrameMs: round(percentile(sorted, 0.99)),
    longestFrameMs: round(sorted.at(-1) ?? 0),
  };
}

/**
 * A number to two decimal places, for a report.
 */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * A budget's limit and kind from benchmarks/budgets.json, or undefined when it is not there.
 */
export function budgetOf(
  budgets: unknown,
  id: string,
): {
  readonly limit: number;
  readonly kind: "min" | "max";
  readonly unit: string;
} | undefined {
  if (typeof budgets !== "object" || budgets === null) return undefined;
  const list: unknown = Reflect.get(budgets, "budgets");
  if (!Array.isArray(list)) return undefined;
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const [limit, kind, unit]: unknown[] = ["limit", "kind", "unit"].map((
      name,
    ) => Reflect.get(entry, name));
    if (
      Reflect.get(entry, "id") !== id || typeof limit !== "number" ||
      !Number.isFinite(limit)
    ) continue;
    if (kind !== "min" && kind !== "max") continue;
    return { limit, kind, unit: typeof unit === "string" ? unit : "" };
  }
  return undefined;
}
