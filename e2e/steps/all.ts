/**
 * @module
 * Every step a scenario can use (#4159), in one table for both kinds of run.
 */
import { StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { benchmarkSteps } from "./benchmarks.ts";
import { boardSteps } from "./board.ts";
import { copyingSteps } from "./copying.ts";
import { devPageSteps } from "./devPage.ts";
import { exportsSteps } from "./exports.ts";
import { historySteps } from "./history.ts";
import { lockingSteps } from "./locking.ts";
import { lookingBackSteps } from "./lookingBack.ts";
import { settingsSteps } from "./settings.ts";
import { typedLeftoversSteps } from "./typedLeftovers.ts";
import { undoingSteps } from "./undoing.ts";

/**
 * The table of every step.
 */
export function allSteps(): StepTable<World> {
  const steps = new StepTable<World>();
  benchmarkSteps(steps);
  boardSteps(steps);
  copyingSteps(steps);
  exportsSteps(steps);
  historySteps(steps);
  lockingSteps(steps);
  lookingBackSteps(steps);
  settingsSteps(steps);
  typedLeftoversSteps(steps);
  undoingSteps(steps);
  devPageSteps(steps);
  return steps;
}
