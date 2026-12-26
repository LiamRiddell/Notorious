/**
 * @module
 * The steps about blocks that cover each other (#4187), and an agent that moves them apart.
 */
import { eventually } from "#test-kit";
import { movesOverlappingApart, overlappingPairs } from "../hands/overlaps.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { stickyOf } from "./board.ts";

/**
 * How far along two stickies that partly cover each other are: much less than a sticky's width.
 */
const PARTLY_COVERED = 40;

/**
 * How long the board has to show blocks apart. The move landed before the agent was answered, so
 * only a reader that lags behind it is waited for.
 */
const APART_MS = 10_000;

/**
 * How long the agent waits between two looks, so asking again never spends its call budget.
 */
const LOOK_PAUSE_MS = 250;

/**
 * Adds to `steps` blocks that cover each other, and an agent that moves them apart.
 */
export function overlappingSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "the sticky {string} partly covers the sticky {string}",
    async (world, args) => {
      await world.person.addsBlocks(world.board, [
        stickyOf(world, textAt(args, 1)),
        { ...stickyOf(world, textAt(args, 0)), x: PARTLY_COVERED },
      ]);
    },
  );
  steps.defineStep(
    "the agent moves the overlapping blocks apart",
    (world) => movesOverlappingApart(world),
  );
  steps.defineStep("the board has no overlapping blocks", async (world) => {
    await eventually(
      async () => (await overlappingPairs(world)).length === 0,
      "the board having no overlapping blocks",
      APART_MS,
      LOOK_PAUSE_MS,
    );
  });
}
