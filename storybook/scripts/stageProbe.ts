/**
 * @module
 * The stages of a keystroke into a table over a dataset, for the performance probe's `--stages`
 * (#1668, goal 6 of 0.21.0). The probe's keystroke reading is one number from a key to the end of
 * the frame that shows it; with the flag on, the page also stamps the moments between: the key
 * (`keydown`), the cell edit's run reaching the dataset (`run`), the window's patch delivered to
 * the rows (`patch`), the first task after it, by when React has committed the redraw (`commit`),
 * and the end of the frame (`paint`). The report names how long each step took at the median and
 * the 95th percentile, so the time above the frame interval can be placed.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["key"] --> RUN["run"] --> PATCH["patch"] --> COMMIT["commit"] --> PAINT["paint"]
 * ```
 */
import { percentile } from "./frameStatistics.ts";

/**
 * The moments one keystroke passed, in milliseconds of the page's clock; a stage the key never
 * reached is left out.
 */
export interface KeyStages {
  readonly key?: number;
  readonly run?: number;
  readonly patch?: number;
  readonly commit?: number;
  readonly paint?: number;
}

/**
 * The steps between the stages, in the order a key passes them.
 */
export const STAGE_STEPS = Object.freeze(
  [
    ["keyToRun", "key", "run"],
    ["runToPatch", "run", "patch"],
    ["patchToCommit", "patch", "commit"],
    ["commitToPaint", "commit", "paint"],
    ["keyToPaint", "key", "paint"],
  ] as const,
);

/**
 * How long one step took across the keys that passed both its stages.
 */
export interface StepStatistics {
  readonly keys: number;
  readonly medianMs: number;
  readonly p95Ms: number;
}

/**
 * The statistics of each step of `stages`, by name; a step no key passed is left out. Stamps that
 * are not finite numbers, or that run backwards, make the key's step unusable and are skipped, so
 * a page that stalled or a hostile page cannot skew a reading.
 */
export function stageStatistics(stages: unknown): Record<string, StepStatistics> {
  const listed: readonly unknown[] = Array.isArray(stages) ? stages : [];
  const report: Record<string, StepStatistics> = {};
  for (const [name, from, to] of STAGE_STEPS) {
    const times = listed.flatMap((entry) => stepOf(entry, from, to));
    if (times.length === 0) continue;
    const sorted = times.toSorted((left, right) => left - right);
    const round = (value: number) => Math.round(value * 10) / 10;
    report[name] = {
      keys: sorted.length,
      medianMs: round(percentile(sorted, 0.5)),
      p95Ms: round(percentile(sorted, 0.95)),
    };
  }
  return report;
}

/**
 * The time from stage `from` to stage `to` of one key, or none when either is missing, is not a
 * finite number, runs backwards or is past ten seconds.
 */
function stepOf(entry: unknown, from: keyof KeyStages, to: keyof KeyStages): number[] {
  if (typeof entry !== "object" || entry === null) return [];
  const start: unknown = Reflect.get(entry, from);
  const end: unknown = Reflect.get(entry, to);
  if (typeof start !== "number" || typeof end !== "number") return [];
  const time = end - start;
  return Number.isFinite(time) && time >= 0 && time <= 10_000 ? [time] : [];
}

/**
 * The script that starts stamping the stages: an empty log that the page's keystroke listener and
 * the harness add to. Without the flag the log is absent and nothing is stamped.
 */
export const START_STAGES = `(() => { globalThis.notoriousProbeStages = []; return true; })()`;

/**
 * The script that stops stamping and answers the log.
 */
export const STOP_STAGES = `(() => {
  const log = globalThis.notoriousProbeStages ?? [];
  globalThis.notoriousProbeStages = undefined;
  return log;
})()`;
