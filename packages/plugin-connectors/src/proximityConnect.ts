/**
 * @module
 * Joining a released block to the block near it (#508, ADR-0249). With the device preference
 * "Connect blocks brought close" on, once a drag's move has been committed the board runs
 * `board.block.connect_near` for the blocks that moved, as a change of its own planned after the
 * move, sent under the move's gesture group so one undo takes back the whole drop (ADR-0417,
 * ADR-0249 addendum). Locks are not asked here: a block locked in place is never in
 * a drag's moves, and the command joins a locked block to a nearby block, as a connector changes
 * neither block. The preference and the drag are the board's; the call is the connectors plugin's
 * (`PagePlugin.lines.nearCalls`, ADR-0397), so with the plugin off a drag joins nothing.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { type CommandCall, pageFeatureIsOn, type SceneBlock } from "@notorious/app/plugin";

/**
 * The most blocks one `board.block.connect_near` reads, the command's own limit (ADR-0248).
 */
export const MOST_NEAR_BLOCKS = 1_000;

/**
 * The held feature of Connect near (ADR-0421).
 */
export const CONNECT_NEAR = "connectors.connectNear";

/**
 * The call that joins the blocks `moved` to their nearest blocks, or none. A frame, a block
 * that is not on the board and a name given twice are left out, since the command refuses a frame
 * or a missing block whole; a drag of more than the command's limit joins the first of them.
 */
export function proximityCalls(
  moved: readonly { readonly id: string }[],
  blocks: readonly SceneBlock[],
): CommandCall[] {
  // Joining blocks brought close is held back for the alpha (ADR-0421): nothing is joined.
  if (!pageFeatureIsOn(CONNECT_NEAR)) return [];
  const joinable = new Set<string>();
  for (const block of blocks) {
    if (blockDefinition(block.kind)?.canContain !== true) joinable.add(block.id);
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const { id } of moved) {
    if (seen.has(id) || !joinable.has(id)) continue;
    seen.add(id);
    if (ids.length < MOST_NEAR_BLOCKS) ids.push(id);
  }
  return ids.length === 0 ? [] : [{ command: "board.block.connect_near", input: { ids } }];
}
