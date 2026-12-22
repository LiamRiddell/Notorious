/**
 * @module
 * Which board an agent's collaboration message edits, so the core knows the agent is working on
 * it and keeps its vault attached. Kept out of `appCore.ts` so the core stays within its size.
 */
import { ownField } from "@notorious/validation";

/**
 * The collaboration messages that change a board: an agent sending one is working on it.
 */
const AGENT_EDITS: ReadonlySet<string> = new Set(["command", "run", "history"]);

/**
 * The board an agent's message edits (a `command`, `run` or `history`), or null for any other.
 */
export function agentEdit(message: unknown): string | null {
  const board = ownField(message, "board");
  const type = ownField(message, "type");
  return typeof type === "string" && AGENT_EDITS.has(type) && typeof board === "string"
    ? board
    : null;
}
