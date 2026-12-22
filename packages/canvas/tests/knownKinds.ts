/**
 * @module
 * The kinds a test process of this package knows (ADR-0368): every shared kind, and no kind a
 * plugin package owns, since no plugin's model part is joined here. A kind's definition is read
 * through `definitionOf`, which fails the test for a kind with none.
 */
import { present } from "#test-kit";
import {
  BLOCK_KINDS,
  type BlockDefinition,
  blockDefinition,
  isBlockKind,
} from "@notorious/model/blocks";

/**
 * Every kind this process has a definition of, in the protocol's order.
 */
export const KNOWN_KINDS = BLOCK_KINDS.filter(isBlockKind);

/**
 * The definition this process holds for `kind`.
 */
export function definitionOf(kind: string): BlockDefinition {
  return present(blockDefinition(kind), kind);
}
