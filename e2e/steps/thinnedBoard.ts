/**
 * @module
 * The steps about a board whose old history was thinned (#4389): the thinning itself, and an agent
 * that writes on the board with a script.
 */
import { assertFalse } from "@std/assert";
import { ThinnedBoard } from "../hands/thinnedBoard.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { stickyOf } from "./board.ts";

/**
 * Adds to `steps` what happens to a board with old history.
 */
export function thinnedBoardSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "the old history of the board is thinned",
    (world) => world.hands(ThinnedBoard).thinsHistory(),
  );
  steps.defineStep("an agent adds a sticky {string} in a script", async (world, args) => {
    const block = JSON.stringify(stickyOf(world, textAt(args, 0)));
    await world.connectAgent("Agent", "coder");
    await world.agentAsks("notorious_run", {
      script: `await notorious.board(${
        JSON.stringify(world.board)
      }).block.add({ block: ${block} });`,
    });
    assertFalse(world.agentAnswer.refused, world.agentAnswer.text);
  });
}
