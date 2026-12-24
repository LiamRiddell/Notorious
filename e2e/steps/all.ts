/**
 * @module
 * Every step a scenario can use (#4159), in one table for both kinds of run. The files of steps
 * beside this one are found by their names (`e2e/runner/stepFiles.ts`): `<feature>.ts` exports the
 * function `<feature>Steps`. A new one needs no line here.
 */
import { stepFilesIn, stepTableOf } from "../runner/stepFiles.ts";
import type { StepTable } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

const FILES = await stepFilesIn(new URL("./", import.meta.url));

/**
 * The table of every step.
 */
export function allSteps(): StepTable<World> {
  return stepTableOf(FILES);
}
