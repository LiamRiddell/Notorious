/**
 * @module
 * What the core answers the chat's card and a turn's undo (agent chat step 10, ADR-0541, ADR-0542):
 * that an answer to an approval card was taken, and how an Undo or a Redo of a turn came out.
 */
import { boolean, type InferReadonly, nullable, number, object, text } from "@notorious/validation";

/**
 * What `app.agent.run.answer` answers (ADR-0541): that the person's answer to the card was taken.
 * A request that is not waiting, or one of another run or window, is refused by name instead.
 */
export const AGENT_APPROVAL_ANSWERED = object({ answered: boolean() });

/**
 * What `app.agent.turn.undo` and `app.agent.turn.redo` answer (ADR-0542): whether the board took the
 * change, how many blocks it put back (`blocks`) and left as they are because someone changed them
 * since (`kept`), whether there was `nothing` to do, and why the board refused, if it did.
 */
export const AGENT_TURN_STEPPED = object({
  done: boolean(),
  blocks: number({ min: 0, max: 1_000_000, whole: true }),
  kept: number({ min: 0, max: 1_000_000, whole: true }),
  nothing: boolean(),
  refused: nullable(text({ max: 400 })),
});

/**
 * What a turn's undo or redo answers.
 */
export type AgentTurnStepped = InferReadonly<typeof AGENT_TURN_STEPPED>;
