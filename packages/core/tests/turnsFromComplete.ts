/**
 * @module
 * Stand-ins for the core's tests that play the model with one function: the turn source over
 * `complete` (`turnsOverCompletions.ts`), and a model source that carries it.
 */
import type { ModelSource } from "../src/modelSourcePort.ts";
import { FAILURE_CODES, turnsFromComplete } from "../src/turnsOverCompletions.ts";

export { FAILURE_CODES, turnsFromComplete };

/**
 * A model source that answers calls through `complete` and runs the chat's turns over it too, so a
 * test that scripts the model's answers drives the whole run.
 */
export function withTurns(
  source: Pick<ModelSource, "available" | "complete" | "discover">,
): ModelSource {
  return { ...source, turns: turnsFromComplete(source) };
}
