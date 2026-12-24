/**
 * @module
 * The history benchmark as a scenario runs it (#4291): the real `benchmarks/history.ts`, in a
 * process of its own with the permissions its task gives it, so a run that never ends is seen as
 * one. A run still going after a deadline is stopped, and says so.
 */
import { fromFileUrl } from "@std/path";
import { check, checkJson, number, object, ownField, unknownValue } from "@notorious/validation";
import { ScenarioError } from "./gherkin.ts";

/**
 * The repository's root, where the task runs the benchmark from.
 */
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * How many edits the board's history holds. Few, since a scenario asks about the agent.
 */
const EDITS = 40;

/**
 * How long a run may take before it is stopped as one that does not end.
 */
const DEADLINE_MS = 90_000;

/**
 * What the benchmark says of the agent: how many writes it made, and the time 95 of 100 took.
 */
const AGENT_MEASURED = object({
  agentWrites: number({ min: 0, max: 2 ** 32, whole: true }),
  agentP95Ms: number({ min: 0, max: DEADLINE_MS }),
});

/**
 * What the benchmark measured of the agent's writes.
 */
export interface AgentMeasured {
  readonly agentWrites: number;
  readonly agentP95Ms: number;
}

/**
 * One finished run: whether it ended by itself, its exit code, and what it printed.
 */
export interface BenchmarkRun {
  readonly ended: boolean;
  readonly code: number;
  readonly printed: string;
  readonly errors: string;
}

/**
 * The agent's writes in what the benchmark `printed`: its last line that is a JSON object. Throws
 * `scenario.step.failed` when there is none, or when it gives no count or no time.
 */
export function measuredIn(printed: string): AgentMeasured {
  const line = printed.split("\n").findLast((one) => one.startsWith("{"));
  if (line === undefined) {
    throw new ScenarioError("scenario.step.failed", "The benchmark printed no result");
  }
  const whole = checkJson(unknownValue(), line, "result");
  const measured = whole.ok
    ? check(AGENT_MEASURED, {
      agentWrites: ownField(whole.value, "agentWrites"),
      agentP95Ms: ownField(whole.value, "agentP95Ms"),
    }, "result")
    : whole;
  if (!measured.ok) {
    const { path, message } = measured.problem;
    throw new ScenarioError("scenario.step.failed", `The benchmark's ${path} ${message}: ${line}`);
  }
  return measured.value;
}

/**
 * The history benchmark of one scenario, and its last run.
 */
export class HistoryBenchmark {
  #answersTheAgent = true;
  #last: BenchmarkRun | null = null;

  /**
   * Has the live board of the runs after this never answer the agent.
   */
  neverAnswersTheAgent(): void {
    this.#answersTheAgent = false;
  }

  /**
   * Runs the benchmark on a board of `blocks` blocks and keeps the run.
   */
  async runs(blocks: number): Promise<void> {
    const child = new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "--allow-env=NOTORIOUS_HOSTED_RUNNER,GITHUB_STEP_SUMMARY",
        "--allow-read",
        "benchmarks/history.ts",
        String(blocks),
        String(EDITS),
        ...(this.#answersTheAgent ? [] : ["--unanswered"]),
      ],
      cwd: ROOT,
      // A missed time only warns, as on a hosted runner (ADR-0658): no scenario asks about a budget.
      env: { NOTORIOUS_HOSTED_RUNNER: "1", GITHUB_STEP_SUMMARY: "" },
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    // A run that never ends is stopped, and remembered as one that did not end by itself.
    let ended = true;
    const deadline = setTimeout(() => {
      ended = false;
      child.kill("SIGKILL");
    }, DEADLINE_MS);
    try {
      const { code, stdout, stderr } = await child.output();
      const decoder = new TextDecoder();
      this.#last = {
        ended,
        code,
        printed: decoder.decode(stdout),
        errors: decoder.decode(stderr),
      };
    } finally {
      clearTimeout(deadline);
    }
  }

  /**
   * The last run. Throws `scenario.step.failed` when the benchmark was not run yet.
   */
  get last(): BenchmarkRun {
    if (this.#last === null) {
      throw new ScenarioError("scenario.step.failed", "The history benchmark was not run yet");
    }
    return this.#last;
  }
}
