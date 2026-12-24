/**
 * @module
 * Runs the `@window` scenarios (#4159): each is one test, or one per theme, with the app's real
 * page open in a browser over the real core on a real vault. `deno task scenarios` runs them
 * after the ones with no window (`scenarios.test.ts`). `deno task verify` does not: its tests
 * step finds test files by name, and this file's name is not one.
 *
 * A run that fails keeps its trace, a picture of the page and the scenario's words under
 * `.scenario-out/`. See `docs/contributing/write-a-scenario.md`.
 */
import { loadSelected, ROOT } from "./runner/load.ts";
import { registerScenarios } from "./runner/register.ts";
import { evidenceOf } from "./runner/window.ts";
import { World } from "./runner/world.ts";
import { allSteps } from "./steps/all.ts";

const steps = allSteps();

registerScenarios(
  await loadSelected("window", Deno.args, steps.takenBy),
  steps,
  {
    start: (run) => World.start("window", run.theme),
    close: (world) => world.close(),
    failed: (world, run, said) =>
      world.keepsEvidence(evidenceOf(ROOT, run), `${run.name}\n${said}\n`),
  },
  (name, run) => Deno.test(name, (test) => run({ step: (step, body) => test.step(step, body) })),
);
