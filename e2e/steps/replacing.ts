/**
 * @module
 * The steps about replacing words on a board (#4187), which the person does in the find bar.
 */
import { FindBar } from "../hands/replacing.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * Adds to `steps` what a person does to replace words.
 */
export function replacingSteps(steps: StepTable<World>): void {
  steps.defineStep("{word} replaces every {string} with {string}", async (world, args) => {
    await world.hands(FindBar).replacesAll(textAt(args, 1), textAt(args, 2));
  });
}
