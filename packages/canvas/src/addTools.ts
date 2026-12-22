/**
 * @module
 * The tools that add a block where the board is clicked: one per kind this process knows, but for
 * a kind that links to another board (a board link), which needs that board and is made by
 * commands of its own, a kind that shows a picture (an image, ADR-0117), which needs the picture,
 * a group (ADR-0126), which needs its members, and a link card (ADR-0120), which needs its
 * address. A Mermaid diagram's tool places one with a starting flowchart and opens its source
 * (#1412). Read from the kind's definition when asked, so a kind a plugin package owns (the
 * stamp) adds once its definition has joined the model (ADR-0368), and not before.
 */
import { BLOCK_KINDS, blockDefinition, type BlockKind } from "@notorious/model/blocks";

/**
 * Whether `tool` adds a block of its kind where the board is clicked.
 */
export function isAddTool(tool: string): tool is BlockKind {
  const fields = blockDefinition(tool)?.fields;
  return fields !== undefined && !fields.target && fields.image !== true &&
    fields.members !== true && fields.linkCard !== true;
}

/**
 * Every tool that adds a block where the board is clicked, in the protocol's order of kinds.
 */
export function addTools(): ReadonlySet<BlockKind> {
  return new Set(BLOCK_KINDS.filter(isAddTool));
}
