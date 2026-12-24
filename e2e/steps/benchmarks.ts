/**
 * @module
 * The steps about the benchmarks (#4291): running one as its task does, and reading what it said.
 */
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { measuredIn } from "../runner/historyBenchmark.ts";
import { numberAt, type StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * The size of the board when a scenario names none.
 */
const BLOCKS = 200;

/**
 * Adds the benchmarks' steps to `steps`.
 */
export function benchmarksSteps(steps: StepTable<World>): void {
  steps.defineStep("the live board never answers the agent", (world) => {
    world.historyBenchmark.neverAnswersTheAgent();
    return Promise.resolve();
  });
  steps.defineStep(
    "I run the history benchmark on a board of {int} blocks",
    (world, args) => world.historyBenchmark.runs(numberAt(args, 0)),
  );
  steps.defineStep(
    "I run the history benchmark",
    (world) => world.historyBenchmark.runs(BLOCKS),
  );
  steps.defineStep(
    "it says how many writes the agent made, more than none, and how long they took",
    (world) => {
      const { agentWrites, agentP95Ms } = measuredIn(world.historyBenchmark.last.printed);
      assert(agentWrites > 0, "The benchmark counted no write of the agent");
      assert(agentP95Ms > 0, "The benchmark gave no time for the agent's writes");
      return Promise.resolve();
    },
  );
  // Whether it had to be stopped is asked first, since a stopped run has an exit code too.
  steps.defineStep("the benchmark ends by itself", (world) => {
    const { ended, code, errors } = world.historyBenchmark.last;
    assert(ended, "The benchmark did not end and had to be stopped");
    assertEquals(code, 0, errors);
    return Promise.resolve();
  });
  steps.defineStep("it fails and says the agent's writes were not answered", (world) => {
    const { ended, code, errors } = world.historyBenchmark.last;
    assert(ended, "The benchmark did not end and had to be stopped");
    assertNotEquals(code, 0, "The benchmark passed");
    assertStringIncludes(errors, "The agent's writes were not answered");
    return Promise.resolve();
  });
}
