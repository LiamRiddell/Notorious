/**
 * @module
 * What a scenario's agent does about blocks that cover each other (#4187): it asks the board which
 * ones do, and moves them apart. Both go through the endpoint, as any agent's calls do.
 */
import type { AgentAnswer } from "../runner/agent.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { World } from "../runner/world.ts";

/**
 * Two blocks that cover each other, by their ids.
 */
export type OverlappingPair = readonly [string, string];

/**
 * Whether `value` is two ids.
 */
function isPair(value: unknown): value is OverlappingPair {
  return Array.isArray(value) && value.length === 2 &&
    value.every((id) => typeof id === "string");
}

/**
 * The pairs `answer`, what `board.block.overlaps` answered, names. Throws `scenario.step.failed`
 * for a refusal and for an answer with no list of pairs in it, so neither reads as a board where
 * nothing overlaps.
 */
export function pairsOf(answer: AgentAnswer): readonly OverlappingPair[] {
  if (answer.refused) {
    throw new ScenarioError("scenario.step.failed", `The agent was refused: ${answer.text}`);
  }
  let pairs: unknown;
  try {
    pairs = JSON.parse(answer.text)?.structuredContent?.pairs;
  } catch (error) {
    throw new ScenarioError("scenario.step.failed", "The agent was answered no JSON", error);
  }
  if (!Array.isArray(pairs) || !pairs.every(isPair)) {
    throw new ScenarioError("scenario.step.failed", `The agent was told no pairs: ${answer.text}`);
  }
  return pairs;
}

/**
 * The blocks of `world`'s board that cover each other, as its agent is told.
 */
export async function overlappingPairs(world: World): Promise<readonly OverlappingPair[]> {
  return pairsOf(await world.agentCalls("board.block.overlaps", {}));
}

/**
 * Has `world`'s agent move every block that covers another apart from it. Throws
 * `scenario.step.failed` when none does. How the agent was answered is left to the steps that
 * follow, which look at the board.
 */
export async function movesOverlappingApart(world: World): Promise<void> {
  const ids = [...new Set((await overlappingPairs(world)).flat())];
  if (ids.length === 0) {
    throw new ScenarioError("scenario.step.failed", "No block of the board covers another");
  }
  await world.agentCalls("board.block.separate", { ids });
}
