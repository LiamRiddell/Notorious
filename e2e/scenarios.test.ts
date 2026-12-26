/**
 * @module
 * Runs the scenarios with no window (#4159): each is one test, against the real core on a real
 * vault. `deno task verify` runs them with the other tests. `deno task scenarios` runs them with
 * the window ones (`windowScenarios.ts`) and takes words after it: a word that starts with `@`
 * keeps the scenarios with that tag, `--affected` those a change can reach, and any other word
 * the feature files under that path.
 *
 * See `docs/contributing/write-a-scenario.md`.
 */
import { loadSelected } from "./runner/load.ts";
import { registerScenarios } from "./runner/register.ts";
import { World } from "./runner/world.ts";
import { allSteps } from "./steps/all.ts";

const steps = allSteps();

registerScenarios(
  await loadSelected("core", Deno.args, steps.takenBy),
  steps,
  { start: (run) => World.start(run), close: (world) => world.close() },
  (name, run) => Deno.test(name, (test) => run({ step: (step, body) => test.step(step, body) })),
);
