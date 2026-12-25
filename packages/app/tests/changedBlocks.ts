/**
 * @module
 * What a change that only changed blocks counts, for the tests that list changes.
 */
import type { ChangeCounts } from "@notorious/protocol";

/**
 * The counts of a change that changed `blocks` blocks and did nothing else.
 */
export function changedBlocks(blocks: number): ChangeCounts {
  return {
    blocks: { added: 0, changed: blocks, removed: 0 },
    connectors: { added: 0, changed: 0, removed: 0 },
  };
}
