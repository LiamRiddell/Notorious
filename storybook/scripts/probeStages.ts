/**
 * @module
 * The performance probe's stages, each announced and each given its own time (#1694's tooling, the
 * 10,000 block readings of ADR-0336). The full probe runs fifteen steps in one browser and used to
 * print only at the end, so a step that never ended looked like a silent run until the machine's
 * cap killed it. Now each step prints a line as it starts and as it ends, a step that outlasts its
 * time (`--stage-timeout=SECONDS`, 180 by default and 600 on a hosted runner) is recorded as hung and the probe moves on to
 * the next, which opens its own story, and `--only=a,b` runs the named steps alone. The report
 * lists every step as done, hung or skipped, and `--enforce` fails on a hung step, so a hang is
 * a finding and never a silent pass.
 *
 * ```mermaid
 * flowchart LR
 *   START["stage starts: one line"] --> RACE{"ends within its time?"}
 *   RACE -->|"yes"| DONE["one line, its seconds, the value"]
 *   RACE -->|"no"| HUNG["one line, recorded as hung, the fallback, the next stage"]
 *   ONLY["--only names it not"] --> SKIP["skipped, the fallback"]
 * ```
 */
import { ArgumentError } from "../../packages/validation/errors.ts";
import { isHostedRunner } from "../../tools/hostedRunner.ts";
import { printLine } from "../../tools/printing.ts";

/**
 * The seconds a stage may take unless `--stage-timeout` says otherwise.
 */
export const DEFAULT_STAGE_SECONDS = 180;

/**
 * The seconds a stage may take on a GitHub hosted runner (ADR-0658) unless `--stage-timeout` says
 * otherwise. A shared runner with a software renderer takes minutes over a stage that takes
 * seconds on the reference machine (the dock stage read over 180 s there), and that is time, not a
 * hang; a stage that never ends is still caught, a little later.
 */
export const HOSTED_STAGE_SECONDS = 600;

/**
 * The most seconds `--stage-timeout` may name: an hour.
 */
export const MOST_STAGE_SECONDS = 3600;

/**
 * How one stage ended.
 */
export interface StageRecord {
  readonly name: string;
  readonly state: "done" | "hung" | "skipped";
  readonly seconds: number;
}

/**
 * What the stages of one run share: their time, which of them run, and how each ended.
 */
export interface StageRun {
  readonly timeoutMs: number;
  readonly only: ReadonlySet<string> | null;
  readonly records: StageRecord[];
  readonly say: (line: string) => void;
  readonly clock: () => number;
}

/**
 * Reads `--stage-timeout=SECONDS` from the arguments: a whole number from 1 to an hour, or the
 * default when it is not given (HOSTED_STAGE_SECONDS on a hosted runner). Anything else is
 * refused by name.
 *
 * @param hosted Whether this is a hosted runner; by default read from the environment.
 */
export function stageTimeoutOf(
  args: readonly string[],
  hosted: boolean = isHostedRunner(),
): number {
  const given = args.find((arg) => arg.startsWith("--stage-timeout="));
  if (given === undefined) return hosted ? HOSTED_STAGE_SECONDS : DEFAULT_STAGE_SECONDS;
  const text = given.slice("--stage-timeout=".length);
  const seconds = /^[0-9]{1,4}$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MOST_STAGE_SECONDS) {
    throw new ArgumentError({
      message: `--stage-timeout takes whole seconds from 1 to ${MOST_STAGE_SECONDS}`,
    });
  }
  return seconds;
}

/**
 * Reads `--only=a,b` from the arguments: the stage names to run, or null for every stage. A name
 * is lowercase words and dashes, at most 40 characters, at most 20 of them.
 */
export function onlyStagesOf(args: readonly string[]): ReadonlySet<string> | null {
  const given = args.find((arg) => arg.startsWith("--only="));
  if (given === undefined) return null;
  const names = given.slice("--only=".length).split(",");
  if (names.length > 20 || !names.every((name) => /^[a-z][a-z0-9-]{0,39}$/.test(name))) {
    throw new ArgumentError({
      message: "--only takes up to 20 stage names of lowercase words and dashes, comma apart",
    });
  }
  return new Set(names);
}

/**
 * A run of stages with the time and the selection the arguments name, printing a line for each
 * start and end.
 */
export function stageRunOf(
  args: readonly string[],
  say: (line: string) => void = printLine,
  clock: () => number = () => performance.now(),
  hosted: boolean = isHostedRunner(),
): StageRun {
  return {
    timeoutMs: stageTimeoutOf(args, hosted) * 1000,
    only: onlyStagesOf(args),
    records: [],
    say,
    clock,
  };
}

/**
 * Runs one stage: skipped (and its fallback answered) when `--only` leaves it out, else started,
 * raced against the time and ended. A stage that outlasts its time is recorded as hung and
 * answers its fallback; the work it left running is told nothing and its late failure is only
 * logged, since the next stage opens its own story. A stage that throws throws on, so a broken
 * probe still stops.
 */
export async function runStage<Reading>(
  stages: StageRun,
  name: string,
  fallback: Reading,
  run: () => Promise<Reading>,
): Promise<Reading> {
  if (stages.only !== null && !stages.only.has(name)) {
    stages.records.push({ name, state: "skipped", seconds: 0 });
    stages.say(`stage ${name}: skipped (--only)`);
    return fallback;
  }
  const started = stages.clock();
  stages.say(`stage ${name}: started`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"hung">((resolve) => {
    timer = setTimeout(() => resolve("hung"), stages.timeoutMs);
  });
  const work = run();
  try {
    const first = await Promise.race([work.then((value) => ({ value })), late]);
    const seconds = Math.round((stages.clock() - started) / 100) / 10;
    if (first === "hung") {
      // The abandoned work may fail later, when the next story navigates the page away.
      void work.then(
        () => undefined,
        (error: unknown) =>
          stages.say(`stage ${name}: the hung work ended with ${describe(error)}`),
      );
      stages.records.push({ name, state: "hung", seconds });
      stages.say(`stage ${name}: HUNG after ${seconds} s, recorded and moved on`);
      return fallback;
    }
    stages.records.push({ name, state: "done", seconds });
    stages.say(`stage ${name}: done in ${seconds} s`);
    return first.value;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A failure's words for the log, never longer than a line.
 */
function describe(error: unknown): string {
  const words = error instanceof Error ? error.message : String(error);
  return words.slice(0, 120);
}

/**
 * Whether no stage of the run hung: a hung stage is a reading that was not taken, so it never
 * passes `--enforce`.
 */
export function noStageHung(records: readonly StageRecord[]): boolean {
  return records.every((record) => record.state !== "hung");
}

/**
 * Whether no stage of a report hung: a hung stage is a reading that was not taken.
 */
export function stagesPass(result: Record<string, unknown>): boolean {
  const stages = result["stages"];
  return !Array.isArray(stages) ||
    noStageHung(stages.filter((record): record is StageRecord => isStageRecord(record)));
}

/**
 * Whether a value in a report's `stages` list is a record of how a stage ended.
 */
function isStageRecord(value: unknown): value is StageRecord {
  return typeof value === "object" && value !== null &&
    typeof Reflect.get(value, "name") === "string" &&
    ["done", "hung", "skipped"].includes(String(Reflect.get(value, "state")));
}
