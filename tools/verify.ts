/**
 * @module
 * `deno task verify`: every gate a change must pass before it is pushed (AGENTS.md).
 * The npm packages are installed first, with nothing beside the install. The gates that only
 * read run side by side, a few at a time; the tests and the bundle size gate each run with nothing
 * beside them. Every step runs even after a failure, each prints its pass or fail line as it
 * finishes, and the summary, in step order, names each failing step with its output, so one run
 * shows everything that needs fixing (ADR-0314).
 */
import { printLine } from "./terminal.ts";
import { ArgumentOutOfRangeError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * One gate: a name a person recognizes and the command that runs it. A step marked `alone`
 * runs with no other step beside it: the install writes `node_modules`, the tests fill every
 * core on their own, and the bundle size gate writes the generated scripts.
 */
export interface Step {
  readonly name: string;
  readonly command: readonly string[];
  readonly alone?: boolean;
}

/**
 * The outcome of one step.
 */
export interface StepResult {
  readonly name: string;
  readonly ok: boolean;
  readonly output: string;
  readonly ms: number;
}

const DENO = Deno.execPath();

/**
 * How the tests step reads the npm packages: from `node_modules` as the install step left it,
 * never installing again. The workspace's `"nodeModulesDir"` is `manual` too (ADR-0608), so a bare
 * `deno test` agrees; under `auto` every worker a test starts checked the whole install under a
 * lock all Deno processes share, so worker starts waited on each other and a full run pushed a
 * worker's first ping past the core's 30 s start budget (#1364, ADR-0315 addendum).
 */
export const TEST_NODE_MODULES = "--node-modules-dir=manual";

/**
 * The gates, in the order they start and are summarized. The npm packages are installed first,
 * alone, so the tests can read them without installing; the read-only gates then run side by
 * side; the tests run in parallel files without checking types again, since the typecheck gate
 * already checked every file.
 */
export const STEPS: readonly Step[] = [
  { name: "install", alone: true, command: [DENO, "install"] },
  { name: "format", command: [DENO, "fmt", "--check"] },
  { name: "lint", command: [DENO, "lint"] },
  { name: "typecheck", command: [DENO, "check", "."] },
  {
    name: "boundaries",
    command: [DENO, "run", "--allow-read", "--allow-net=jsr.io", "tools/boundaries.ts"],
  },
  {
    // No shipped source names the dev feedback tool, which must never ship (ADR-0562).
    name: "dev feedback exclusion",
    command: [DENO, "run", "--allow-read", "tools/devFeedback/exclusion.ts"],
  },
  { name: "budgets", command: [DENO, "run", "--allow-read", "tools/budgets.ts"] },
  {
    name: "migrations",
    command: [DENO, "run", "--allow-read", "--allow-env", "tools/migrationCheck.ts"],
  },
  { name: "doc links", command: [DENO, "run", "--allow-read", "tools/documentLinks.ts"] },
  {
    // The goal counts of the plan page are what its goal tables say (ADR-0716).
    name: "release counts",
    command: [DENO, "run", "--allow-read", "tools/releaseCounts.ts", "--check"],
  },
  { name: "style", command: [DENO, "run", "--allow-read", "tools/style/main.ts", "--summary"] },
  {
    // Every locked package's license is compatible with AGPL-3.0. The answers are kept in
    // `.cache/licenses.json`, so only a package the lock added is looked up (#1205).
    name: "licenses",
    command: [
      DENO,
      "run",
      "--allow-read",
      "--allow-write=.cache",
      "--allow-net=registry.npmjs.org,jsr.io",
      "tools/licenses.ts",
    ],
  },
  {
    name: "tests",
    alone: true,
    command: [
      DENO,
      "test",
      "--parallel",
      "--no-check",
      TEST_NODE_MODULES,
      "--allow-read",
      "--allow-write",
      "--allow-run",
      "--allow-env",
      // The `ai` package reads the host name when it loads (ADR-0532); nothing else of the system.
      "--allow-sys=hostname",
      "--allow-net=jsr.io,registry.npmjs.org,127.0.0.1",
    ],
  },
  {
    // The rendered UI check (ADR-0570): it builds Storybook and draws the stories of
    // the UI files the change touches, so it runs alone and only when such a file changed.
    // `NOTORIOUS_SKIP_UI_CHECK=1` skips it, loudly, on a machine with no browser.
    name: "ui check",
    alone: true,
    command: [
      DENO,
      "run",
      "--allow-read",
      "--allow-write=.uicheck,dist/storybook,storybook,tools/uiBaseline.json",
      "--allow-run",
      "--allow-env",
      "tools/uiGateRun.ts",
    ],
  },
  {
    name: "bundle size",
    alone: true,
    command: [
      DENO,
      "run",
      "--allow-read",
      "--allow-write=apps/desktop/ui/generated",
      "--allow-run",
      "--allow-env",
      "tools/bundleSize.ts",
    ],
  },
];

/**
 * How many steps run side by side at most. Four keeps the read-only gates from crowding each
 * other on a machine of eight cores, where the typecheck alone takes one core and much memory.
 */
export const STEP_CONCURRENCY = 4;

/**
 * How long a step may be silent, and run in all, before verify stops it as hung. The slowest
 * single test seen on a busy Windows machine takes about four minutes, so ten silent minutes
 * is a hang and not a slow test.
 */
export interface StepLimits {
  readonly stallMs: number;
  readonly totalMs: number;
}

/**
 * The limits every step runs under unless a caller gives its own.
 */
export const STEP_LIMITS: StepLimits = Object.freeze({
  stallMs: 10 * 60_000,
  totalMs: 90 * 60_000,
});

/**
 * Refuses a limit that is not a positive, finite number of milliseconds, so a typo can never
 * switch the watchdog off.
 */
function checkLimits(limits: StepLimits): void {
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new ArgumentOutOfRangeError({
        message: `the step limit ${name} must be a positive number, not ${value}`,
      });
    }
  }
}

/**
 * Ends a step's process and everything it started. Windows keeps a parent's children alive
 * when it dies, so there the whole tree goes.
 */
async function killTree(child: Deno.ChildProcess): Promise<void> {
  try {
    if (Deno.build.os === "windows") {
      await new Deno.Command("taskkill", {
        args: ["/PID", String(child.pid), "/T", "/F"],
        stdout: "null",
        stderr: "null",
      }).output();
    }
    child.kill("SIGKILL");
  } catch (error) {
    // Deno refuses to kill a process that has already ended with a TypeError, which is all the
    // watchdog wanted; any other failure is logged, and the run goes on.
    if (!(error instanceof TypeError)) logError(UnexpectedError.from(error));
  }
}

/**
 * The last few lines a step printed, for the message that says where it stopped.
 */
function lastLines(text: string, count: number): string {
  const lines = text.trimEnd().split("\n").slice(-count);
  return lines.join("") === "" ? "(it printed nothing)" : lines.join("\n");
}

/**
 * Collects what a step prints, and when it last printed.
 */
class StepOutput {
  lastAt = performance.now();
  recent = "";

  async drain(stream: ReadableStream<Uint8Array>): Promise<string> {
    // One decoder per stream, so a character split across two chunks is not mixed with the
    // other stream's bytes.
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of stream) {
      this.lastAt = performance.now();
      const piece = decoder.decode(chunk, { stream: true });
      text += piece;
      this.recent = (this.recent + piece).slice(-4_000);
    }
    return text;
  }
}

/**
 * Why a step should be stopped now, or null while it is within its limits.
 */
function overLimit(started: number, lastAt: number, limits: StepLimits): string | null {
  const now = performance.now();
  if (now - lastAt >= limits.stallMs) {
    return `printed nothing for ${Math.round(limits.stallMs / 1000)} s`;
  }
  if (now - started >= limits.totalMs) {
    return `ran longer than ${Math.round(limits.totalMs / 1000)} s`;
  }
  return null;
}

/**
 * Runs one step in `cwd` and captures its output. A step that prints nothing for
 * `limits.stallMs`, or runs longer than `limits.totalMs`, is stopped and fails with a message
 * that names the step, the limit and the last lines it printed, so a hung test is a failure to
 * read and never a silent wait.
 */
export async function runStep(
  step: Step,
  cwd: string,
  limits: StepLimits = STEP_LIMITS,
): Promise<StepResult> {
  checkLimits(limits);
  const [program, ...args] = step.command;
  if (program === undefined) {
    return { name: step.name, ok: false, output: "the step has no command", ms: 0 };
  }
  const started = performance.now();
  const child = new Deno.Command(program, {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
    env: { NO_COLOR: "1" },
  }).spawn();
  const printed = new StepOutput();
  let stopped: string | null = null;
  // The watchdog looks often enough to act within a quarter of the shortest limit.
  const tick = Math.max(10, Math.min(1_000, Math.min(limits.stallMs, limits.totalMs) / 4));
  const watchdog = setInterval(() => {
    if (stopped !== null) return;
    stopped = overLimit(started, printed.lastAt, limits);
    if (stopped !== null) void killTree(child);
  }, tick);
  try {
    // Both streams are read as they arrive, so a full pipe can never stall the step itself.
    const [stdout, stderr, status] = await Promise.all([
      printed.drain(child.stdout),
      printed.drain(child.stderr),
      child.status,
    ]);
    const text = (stdout + stderr).trim();
    const ms = Math.round(performance.now() - started);
    if (stopped === null) return { name: step.name, ok: status.success, output: text, ms };
    // A step the watchdog stopped fails with the reason first, then whatever it had printed.
    const message = `verify stopped the "${step.name}" step: it ${stopped} and is taken to be ` +
      `hung. The last lines it printed (the test named last was running):\n` +
      lastLines(printed.recent, 8);
    return { name: step.name, ok: false, output: `${message}\n\n${text}`.trim(), ms };
  } finally {
    clearInterval(watchdog);
  }
}

/**
 * Refuses a cap that is not a whole number of at least one, so a typo can never run nothing or
 * run everything at once.
 */
function checkConcurrency(concurrency: number): void {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new ArgumentOutOfRangeError({
      message: `the step concurrency must be a whole number of at least 1, not ${concurrency}`,
    });
  }
}

/**
 * The items cut into groups that run one after another: each run of items that may share is one
 * group, and each item that runs alone is a group of its own.
 */
function groupsOf<Item>(items: readonly Item[], alone: (item: Item) => boolean): Item[][] {
  const groups: Item[][] = [];
  let shared: Item[] = [];
  for (const item of items) {
    if (!alone(item)) {
      shared.push(item);
      continue;
    }
    if (shared.length > 0) groups.push(shared);
    shared = [];
    groups.push([item]);
  }
  if (shared.length > 0) groups.push(shared);
  return groups;
}

/**
 * Runs `items` with at most `concurrency` of them at once and answers their results in the
 * items' order, whatever order they finish in. Items that may share run side by side, in the
 * order given; an item for which `alone` answers true waits for everything before it and runs
 * with nothing beside it. `run` must not reject: a step's failure is a result, not an error.
 */
export async function schedule<Item, Result>(
  items: readonly Item[],
  concurrency: number,
  alone: (item: Item) => boolean,
  run: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  checkConcurrency(concurrency);
  const finished: { readonly index: number; readonly result: Result }[] = [];
  let offset = 0;
  for (const group of groupsOf(items, alone)) {
    const start = offset;
    let next = 0;
    // Each worker takes the next item that has not started, until none is left.
    const worker = async (): Promise<void> => {
      for (let index = next++; index < group.length; index = next++) {
        const item = group[index];
        if (item !== undefined) finished.push({ index: start + index, result: await run(item) });
      }
    };
    const workers = Math.min(concurrency, group.length);
    await Promise.all(Array.from({ length: workers }, worker));
    offset += group.length;
  }
  return finished.sort((left, right) => left.index - right.index).map((entry) => entry.result);
}

/**
 * How `runSteps` runs: the watchdog's limits, how many steps may share, and what to do with
 * each result the moment its step finishes.
 */
export interface RunOptions {
  readonly limits?: StepLimits;
  readonly concurrency?: number;
  readonly onResult?: (result: StepResult) => void;
}

/**
 * Runs one step and turns a step that could not even start, such as a program that is not
 * there, into a failed result, so one broken step never stops the others.
 */
async function runStepSafely(step: Step, cwd: string, limits: StepLimits): Promise<StepResult> {
  try {
    return await runStep(step, cwd, limits);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { name: step.name, ok: false, output: `the step could not start: ${reason}`, ms: 0 };
  }
}

/**
 * Runs every step, those that may share side by side up to the cap, and returns the results in
 * step order. `onResult` hears each result as its step finishes.
 */
export async function runSteps(
  steps: readonly Step[],
  cwd: string,
  options: RunOptions = {},
): Promise<StepResult[]> {
  const limits = options.limits ?? STEP_LIMITS;
  checkLimits(limits);
  return await schedule(
    steps,
    options.concurrency ?? STEP_CONCURRENCY,
    (step) => step.alone === true,
    async (step) => {
      const result = await runStepSafely(step, cwd, limits);
      options.onResult?.(result);
      return result;
    },
  );
}

/**
 * The prefix of a line a step prints to be shown even when it passes: the UI check's report
 * count, or the notice that it was skipped.
 */
export const NOTE_PREFIX = "verify note: ";

/**
 * The notes a step printed, in order, without their prefix.
 */
export function notesOf(result: StepResult): string[] {
  return result.output.split("\n").map((line) => line.trimEnd())
    .filter((line) => line.startsWith(NOTE_PREFIX)).map((line) => line.slice(NOTE_PREFIX.length));
}

/**
 * The line that says whether one step passed, and how long it took. A step whose first note starts
 * with "skipped" says `skipped`, not `pass`; the first note follows the timing.
 */
export function resultLine(result: StepResult): string {
  const notes = notesOf(result);
  const first = notes[0];
  const skipped = result.ok && first?.startsWith("skipped") === true;
  const word = skipped ? "skipped" : result.ok ? "pass" : "FAIL";
  return `${word}  ${result.name} (${result.ms} ms)${first === undefined ? "" : `: ${first}`}`;
}

/**
 * The summary a person reads: one line per step, the notes of the steps that printed them, then
 * the output of each failure.
 */
export function summarize(results: readonly StepResult[]): string {
  const lines = results.map(resultLine);
  for (const noted of results.filter((result) => notesOf(result).length > 0)) {
    lines.push("", `--- ${noted.name} ---`, ...notesOf(noted));
  }
  for (const failed of results.filter((result) => !result.ok)) {
    lines.push("", `--- ${failed.name} failed ---`, failed.output || "(no output)");
  }
  const failures = results.filter((result) => !result.ok).length;
  lines.push(
    "",
    failures === 0 ? "verify: every gate passed." : `verify: ${failures} gate(s) failed.`,
  );
  return lines.join("\n");
}

if (import.meta.main) {
  const results = await runSteps(STEPS, Deno.cwd(), {
    onResult: (result) => printLine(resultLine(result)),
  });
  printLine("");
  printLine(summarize(results));
  if (results.some((result) => !result.ok)) Deno.exit(1);
}
