/**
 * @module
 * How much text a block's body holds: every block at most `MAX_TEXT` characters, and a kind with
 * a smaller limit of its own (a shape's 6,000, ADR-0082) at most that. The board, a fragment and
 * the collaboration server all ask here, so they refuse the same text.
 */
import { MAX_TEXT } from "./limits.ts";
import { blockDefinition } from "./blocks/registry.ts";

/**
 * The most characters a block of `kind` holds in its body: its kind's own limit, or every
 * block's, `MAX_TEXT`, for a kind with none or a name that is no kind.
 */
export function textLimitOf(kind: unknown): number {
  return blockDefinition(kind)?.fields.maxText ?? MAX_TEXT;
}
