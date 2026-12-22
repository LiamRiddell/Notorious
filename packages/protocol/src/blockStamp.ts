/**
 * @module
 * When and by whom a block was made, and last changed (#227, ADR-0226). The collaboration server
 * writes both stamps from the writer that sent the change and its own clock, so a stamp is never
 * something an edit says: no edit, command or tool carries a `created` or `edited` field to set,
 * and the block specification of an `add` refuses one by name. They are only read back, in every
 * block a read returns, for the Info submenu and the `board_block_info` tool.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["Any edit of a block,<br/>sent by a writer"] -->|"the server stamps writer and time"| STORED["created, edited on the block"]
 *   STORED --> READ["Every read: the block's stamps"]
 *   READ --> INFO["Info submenu: Created by Ana, Edited by Agent: Scout"]
 *   CLIENT["A client naming a stamp"] -->|"refused: no such field"| EDIT
 * ```
 */
import { type InferReadonly, number, object, oneOf, text } from "@notorious/validation";
import { MAX_NAME, WRITER_KINDS } from "./collaboration.ts";

/**
 * A stamp: a person or an agent, the name they wrote under, and the time on the server's clock in
 * milliseconds since the epoch.
 */
export const BLOCK_STAMP = object({
  kind: oneOf(WRITER_KINDS),
  name: text({ max: MAX_NAME }),
  at: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A stamp.
 */
export type BlockStamp = InferReadonly<typeof BLOCK_STAMP>;
