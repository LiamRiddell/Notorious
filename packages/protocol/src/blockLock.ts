/**
 * @module
 * The lock a block stores (#132, ADR-0071): a property of the board, saved with it, that stops
 * everyone, person or agent, moving, editing, restyling, restacking or removing the block until
 * someone unlocks it. It is not the held lock of the collaboration server (`board.lock.acquire`),
 * which is a short claim kept in memory and shown as Hold: the two never share a name, a refusal
 * code or an icon. A locked block also names who locked it, a person or an agent, so a refusal can
 * say "Locked by Ana" and an agent cannot unlock what a person locked.
 *
 * ```mermaid
 * flowchart LR
 *   LOCK["board.block.lock"] -->|"lock edit, the writer stamped"| STORED["locked, lockedBy on the block"]
 *   STORED -->|"every change but connectors"| REFUSED["locked_block: Locked by Ana"]
 *   UNLOCK["board.block.unlock, unlock_all"] -->|"an agent: only an agent's lock"| STORED
 * ```
 */
import { type InferReadonly, object, oneOf, text } from "@notorious/validation";
import { MAX_NAME, WRITER_KINDS } from "./collaboration.ts";

/**
 * Who locked a block: a person or an agent, and the name they wrote under.
 */
export const LOCK_OWNER = object({ kind: oneOf(WRITER_KINDS), name: text({ max: MAX_NAME }) });

/**
 * Who locked a block.
 */
export type LockOwner = InferReadonly<typeof LOCK_OWNER>;

/**
 * What a lock edit can name besides a block (#1099, ADR-0300): `connector`, a line. A lock edit
 * that names no item locks a block, as every lock edit did before.
 */
export const LOCKED_ITEMS = ["connector"] as const;

/**
 * The most blocks one `board.block.lock` or `board.block.unlock` names: a selection of a whole
 * 10,000-block board.
 */
export const MAX_LOCKED_BLOCKS = 10_000;

/**
 * What the status line and a refusal say about a locked block, naming who locked it when known.
 */
export function lockedMessage(owner: LockOwner | null): string {
  return owner === null ? "Locked" : `Locked by ${owner.name}`;
}
