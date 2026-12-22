/**
 * @module
 * Who last changed a sticky's text (#206, ADR-0185). The collaboration server stamps it on the
 * block from the writer that sent the change, so it is the writer's own name and kind and never
 * something an edit says: no edit, command or tool carries an `author` field to set, and the
 * block specification of an `add` refuses one by name. It is only read back, in every block a
 * read returns, so a sticky can print it at its bottom edge when its person turns on Show author.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["A text edit on a sticky,<br/>sent by a writer"] -->|"the server stamps the writer"| STORED["author on the block"]
 *   STORED --> READ["Every read: the block's author"]
 *   READ --> LABEL["Sticky label: Ana, or Agent: Scout"]
 *   CLIENT["A client naming an author"] -->|"refused: no such field"| EDIT
 * ```
 */
import { type InferReadonly, object, oneOf, text } from "@notorious/validation";
import { MAX_NAME, WRITER_KINDS } from "./collaboration.ts";

/**
 * A block's author: a person or an agent, and the name they wrote under.
 */
export const BLOCK_AUTHOR = object({ kind: oneOf(WRITER_KINDS), name: text({ max: MAX_NAME }) });

/**
 * A block's author.
 */
export type BlockAuthor = InferReadonly<typeof BLOCK_AUTHOR>;
