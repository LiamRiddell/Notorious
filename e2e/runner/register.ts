/**
 * @module
 * Makes each scenario a test (#4159): one `Deno.test` per scenario, one step of it per Gherkin
 * step. Every step is found before the first runs, so an undefined step fails the scenario
 * before it touches anything, and a step that fails is named in the words of the feature file.
 */
import { type Scenario, ScenarioError, type ScenarioStep } from "./gherkin.ts";
import { runsOf, type ScenarioRun } from "./select.ts";
import type { FoundStep, StepTable } from "./steps.ts";

/**
 * The part of a test context the runner uses.
 */
export interface StepContext {
  step(name: string, run: () => Promise<void>): Promise<boolean>;
}

/**
 * Where scenarios are registered: `Deno.test` in a run, a list in the runner's own tests.
 */
export type RegisterTest = (name: string, run: (context: StepContext) => Promise<void>) => void;

/**
 * How a scenario's world is started and closed.
 */
export interface WorldMaker<W> {
  /**
   * Starts the world `run` asks for.
   */
  start(run: ScenarioRun): Promise<W>;
  /**
   * Keeps what shows why `run` failed at the step `said`, before the world closes, and answers
   * where it is kept, or null when there is nothing to keep.
   */
  failed?(world: W, run: ScenarioRun, said: string): Promise<string | null>;
  close(world: W): Promise<void>;
}

/**
 * A step as the feature file says it, with where it is.
 */
function said(scenario: Scenario, step: ScenarioStep): string {
  return `${scenario.path}:${step.line} ${step.keyword} ${step.text}`;
}

/**
 * Runs `step` as a test step of `context`, and answers what it failed with, or null when it held.
 */
async function failureOf<W>(
  step: ScenarioStep,
  body: FoundStep<W>,
  world: W,
  context: StepContext,
): Promise<{ readonly why: unknown } | null> {
  const failures: { readonly why: unknown }[] = [];
  await context.step(`${step.keyword} ${step.text}`, async () => {
    try {
      await body.run(world, body.args, step);
    } catch (error) {
      failures.push({ why: error });
      throw error;
    }
  });
  return failures[0] ?? null;
}

/**
 * The function of each step of `scenario`. Throws what `findStep` throws for a step with no one
 * sentence, and says where the step is.
 */
function foundSteps<W>(
  scenario: Scenario,
  steps: StepTable<W>,
): { readonly step: ScenarioStep; readonly body: FoundStep<W> }[] {
  return scenario.steps.map((step) => {
    try {
      return { step, body: steps.findStep(step.text) };
    } catch (error) {
      if (!(error instanceof ScenarioError)) throw error;
      throw new ScenarioError(error.problem, `${said(scenario, step)}: ${error.message}`, error);
    }
  });
}

/**
 * The error of a scenario whose `step` failed with `why`; `kept` is where what shows why is, or null.
 */
function stepFailed(
  scenario: Scenario,
  step: ScenarioStep,
  why: unknown,
  kept: string | null,
): ScenarioError {
  const rule = scenario.rule === null ? "" : `, under the rule "${scenario.rule}"`;
  const shown = kept === null ? "" : `. What shows why is in ${kept}`;
  // The rows of an Outline can share a name and a step's line; the row's own line tells.
  const where = `${said(scenario, step)} (the scenario at line ${scenario.line}${rule})`;
  return new ScenarioError("scenario.step.failed", where + shown, why);
}

/**
 * Runs `run`'s scenario in a world of its own. Throws what `foundSteps` throws, and
 * `scenario.step.failed`, with the step's own failure as its cause, for the first step that does not
 * hold. The world is closed whatever happened.
 */
async function runScenario<W>(
  run: ScenarioRun,
  steps: StepTable<W>,
  worlds: WorldMaker<W>,
  context: StepContext,
): Promise<void> {
  const scenario = run.scenario;
  // Every step is found before the world starts, so a step nobody wrote fails at once.
  const found = foundSteps(scenario, steps);
  const world = await worlds.start(run);
  try {
    for (const { step, body } of found) {
      const failure = await failureOf(step, body, world, context);
      if (failure === null) continue;
      // What shows why is kept while the world is still open; closing it is the finally's.
      const kept = await worlds.failed?.(world, run, said(scenario, step)) ?? null;
      throw stepFailed(scenario, step, failure.why, kept);
    }
  } finally {
    await worlds.close(world);
  }
}

/**
 * Registers one test per run of each scenario of `scenarios` with `register`, named as
 * `runsOf` names it, each running in a world of its own from `worlds`.
 */
export function registerScenarios<W>(
  scenarios: readonly Scenario[],
  steps: StepTable<W>,
  worlds: WorldMaker<W>,
  register: RegisterTest,
): void {
  for (const run of scenarios.flatMap(runsOf)) {
    register(run.name, (context) => runScenario(run, steps, worlds, context));
  }
}
