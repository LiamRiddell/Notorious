/**
 * @module
 * The entries a batch of changes lists, one for each command that went into it, and the session a
 * change the board makes itself (a plugin's migration, #1562) is listed under.
 */
import type { BoardOperation, Commit } from "@notorious/protocol";
import { touchesComments } from "./mentions.ts";

/**
 * The session a change the board makes of its own is listed under: no writer's, so no writer's
 * undo takes it back and every client reads it as the board's.
 */
export const OWN_SESSION = "board";

/**
 * One command's entry in a batch of changes; `comments` is set only when it changed a comment.
 */
export function commitOf(
  session: string,
  id: number,
  seq: number,
  blocks: readonly string[],
  note: string | null,
  operations: readonly BoardOperation[],
): Commit {
  const base = { session, id, seq, blocks: [...blocks], note };
  return operations.some(touchesComments) ? { ...base, comments: true } : base;
}
