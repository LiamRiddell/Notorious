/**
 * @module
 * Every step a scenario can use (#4159), in one table for both kinds of run.
 */
import { StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { boardSteps } from "./board.ts";
import { exportsSteps } from "./exports.ts";
import { settingsSteps } from "./settings.ts";
import { typedLeftoversSteps } from "./typedLeftovers.ts";

/**
 * The table of every step.
 */
export function allSteps(): StepTable<World> {
  const steps = new StepTable<World>();
  boardSteps(steps);
  exportsSteps(steps);
  settingsSteps(steps);
  typedLeftoversSteps(steps);
  return steps;
}
