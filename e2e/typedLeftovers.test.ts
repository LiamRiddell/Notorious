/**
 * @module
 * The scenarios of `e2e/scenarios/settings/typedLeftovers.feature` (#4247), each a test under
 * its own name, so the promise and the test that holds it are found by the same words. The
 * steps are the scenario runner's own.
 */
import { loadScenarios } from "./runner/load.ts";
import { registerScenarios } from "./runner/register.ts";
import { World } from "./runner/world.ts";
import { allSteps } from "./steps/all.ts";

const steps = allSteps();
const FEATURE = "e2e/scenarios/settings/typedLeftovers.feature";

for (const scenario of await loadScenarios(steps.takenBy)) {
  if (scenario.path.replaceAll("\\", "/") !== FEATURE) continue;
  registerScenarios(
    [scenario],
    steps,
    { start: () => World.start(), close: (world) => world.close() },
    (_, run) =>
      Deno.test(scenario.name, (test) => run({ step: (step, body) => test.step(step, body) })),
  );
}
