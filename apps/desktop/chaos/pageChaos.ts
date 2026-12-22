/**
 * @module
 * The page's chaos run (#1275, docs/architecture/errors.md): a window's page broken at random,
 * over and over, for a stretch of simulated time, under the host's real watchdog and the real
 * crash log. The page hangs, throws so it can no longer run, has regions fail and errors nothing
 * handles, goes to the tray and back, and is reloaded by the person. Afterwards no minute holds
 * more than three recovery reloads, a page that hung was reloaded or stopped within seven seconds
 * when shown and a little over three minutes when hidden, a hidden page was never reloaded for a
 * silence under three minutes, each recovery was told to the page at most once, and the crash
 * log stayed within its bounds. The tests run a short stretch; the
 * clock is the run's own, so it takes milliseconds.
 *
 * ```mermaid
 * flowchart LR
 *   PAGE["a page: beats, hangs, fails, hides, reloads"] --> DOG["PageWatchdog"]
 *   DOG -->|"reload"| PAGE
 *   DOG --> LOG["CrashLog, files in memory"]
 *   DOG --> CHECK["at most 3 reloads a minute; hangs answered; the log bounded"]
 * ```
 */
import { seededRandom } from "@notorious/model";
import { type CrashFiles, CrashLog } from "@notorious/core";
import { MAX_CRASH_ENTRIES } from "@notorious/protocol/crashLog";
import {
  PAGE_HIDDEN_SILENT_MS,
  PAGE_RELOADS_PER_MINUTE,
  PAGE_SILENT_MS,
} from "@notorious/protocol/pageWatch";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { PageWatchdog } from "../pageWatchdog.ts";

/**
 * How a page chaos run goes: its seed and how many simulated seconds it lasts.
 */
export interface PageChaosOptions {
  readonly seed: number;
  readonly seconds: number;
}

/**
 * What a run found: the counts, and each broken promise, which a good run has none of.
 */
export interface PageChaosReport {
  readonly reloads: number;
  readonly stops: number;
  readonly hangs: number;
  readonly recoveredTold: number;
  readonly logged: number;
  readonly problems: readonly string[];
}

/**
 * The page the run breaks: what it is doing, and since when.
 */
interface SimulatedPage {
  state: "running" | "hung" | "loading";
  visible: boolean;
  hungAt: number;
  loadingUntil: number;
}

/**
 * Crash log files in memory.
 */
function memoryFiles(): CrashFiles & { readonly count: () => number } {
  const files = new Map<string, string>();
  return {
    names: () => Promise.resolve([...files.keys()]),
    read: (name) => Promise.resolve(files.get(name) ?? null),
    write: (name, text) => Promise.resolve(void files.set(name, text)),
    remove: (name) => Promise.resolve(void files.delete(name)),
    count: () => [...files.keys()].filter((name) => name.endsWith(".json")).length,
  };
}

/**
 * An error's wire form as the page sends it.
 */
function wire(code: string): Record<string, unknown> {
  const part = code === "region.failed" ? "region" : "page";
  return { kind: "notorious.error", name: "TypeError", code, part, message: "chaos" };
}

/**
 * The run's state: the clock, the page, and what the watchdog did.
 */
interface Run {
  now: number;
  readonly page: SimulatedPage;
  readonly reloads: number[];
  readonly problems: string[];
  hangs: number;
  stops: number;
  recoveredTold: number;
}

/**
 * One simulated second of the page: it beats while it runs, and something may break it.
 */
function step(run: Run, dog: PageWatchdog, random: () => number): void {
  const { page } = run;
  if (page.state === "loading" && run.now >= page.loadingUntil) page.state = "running";
  if (page.state !== "running") return;
  const answer = dog.hear({ kind: "beat", visible: page.visible });
  if (answer !== null && "recovered" in answer && answer.recovered) run.recoveredTold += 1;
  const roll = random();
  if (roll < 0.04) {
    page.state = "hung";
    page.hungAt = run.now;
    run.hangs += 1;
  } else if (roll < 0.07) {
    const answered = dog.hear({ kind: "report", error: wire("page.failed") });
    if (answered !== null && "did" in answered && answered.did === "stopped") run.stops += 1;
  } else if (roll < 0.12) {
    dog.hear({ kind: "report", error: wire("region.failed") });
  } else if (roll < 0.17) {
    dog.hear({ kind: "report", error: wire("page.unhandled") });
  } else if (roll < 0.2) {
    page.visible = !page.visible;
  } else if (roll < 0.21 || (dog.stopped && roll < 0.5)) {
    // The person reloads, the crash screen's Reload among them.
    dog.hear({ kind: "leaving" });
    page.state = "loading";
    page.loadingUntil = run.now + 1_000;
  }
}

/**
 * Checks that a shown, hung page was answered in time, and that the reloads never loop.
 */
function judge(run: Run, dog: PageWatchdog): void {
  const { page } = run;
  const allowed = (page.visible ? PAGE_SILENT_MS : PAGE_HIDDEN_SILENT_MS) + 2_000;
  const overdue = page.state === "hung" && !dog.stopped && run.now - page.hungAt > allowed;
  if (overdue) run.problems.push(`a page hung at ${page.hungAt} was left at ${run.now}`);
  const recent = run.reloads.filter((at) => run.now - at < 60_000);
  if (recent.length > PAGE_RELOADS_PER_MINUTE) {
    run.problems.push(`${recent.length} reloads in the minute before ${run.now}`);
  }
}

/**
 * Runs the page's chaos for `options.seconds` simulated seconds and reports what it found.
 */
export async function runPageChaos(options: PageChaosOptions): Promise<PageChaosReport> {
  const random = seededRandom(options.seed);
  const files = memoryFiles();
  const run: Run = {
    now: Date.UTC(2026, 9, 30, 12),
    page: { state: "running", visible: true, hungAt: 0, loadingUntil: 0 },
    reloads: [],
    problems: [],
    hangs: 0,
    stops: 0,
    recoveredTold: 0,
  };
  const log = new CrashLog({
    files,
    writer: "host",
    version: "0.8.0",
    now: () => run.now,
    report: () => {},
  });
  const dog = new PageWatchdog({
    reload: () => {
      const { page } = run;
      if (!page.visible && page.state === "hung" && run.now - page.hungAt < PAGE_HIDDEN_SILENT_MS) {
        run.problems.push(`a hidden page was reloaded for a short silence at ${run.now}`);
      }
      run.reloads.push(run.now);
      run.page.state = "loading";
      run.page.loadingUntil = run.now + 1_000 + Math.floor(random() * 2_000);
    },
    record: (error, did) => void log.record(error, did),
    now: () => run.now,
  });
  // The run's own errors go nowhere while it runs; the crash log is what it checks.
  const unroute = routeErrorLog(() => {});
  for (let second = 0; second < options.seconds; second++) {
    run.now += 1_000;
    step(run, dog, random);
    dog.check();
    judge(run, dog);
  }
  await log.settled();
  unroute();
  if (files.count() > MAX_CRASH_ENTRIES) run.problems.push(`${files.count()} entries kept`);
  if (run.recoveredTold > run.reloads.length) run.problems.push("a recovery was told twice");
  const read = await log.readSinceSeen();
  return {
    reloads: run.reloads.length,
    stops: run.stops,
    hangs: run.hangs,
    recoveredTold: run.recoveredTold,
    logged: read.total,
    problems: run.problems,
  };
}
