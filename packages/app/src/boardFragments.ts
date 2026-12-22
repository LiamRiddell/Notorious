/**
 * @module
 * Board fragments from the board as the page holds it (ADR-0066): the blocks and connectors the
 * core last sent through the board's subscription, read as a fragment source, so the page makes
 * the same fragment `board.blocks.copy` would, at once. A copy must be answered while the
 * browser's `copy` event is still being handled, which a round trip to the core cannot be.
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { isBlockKind } from "@notorious/model/blocks";
import {
  fragmentOf,
  type FragmentResult,
  type FragmentSource,
  plainFragmentSource,
} from "@notorious/model/fragment";

/**
 * A fragment source over the page's blocks and connectors. A block of a kind this build does not
 * know is left out, as the board leaves it out of every read, and what the page knows of a board
 * link's board (`link`, read from this vault) stays behind: a copy carries only the `target`.
 */
export function sceneFragmentSource(
  blocks: readonly SceneBlock[],
  connectors: readonly SceneConnector[],
): FragmentSource {
  const known = blocks.flatMap(({ link: _link, points, ...block }) =>
    isBlockKind(block.kind)
      ? [{ ...block, kind: block.kind, ...(points === undefined ? {} : { points: [...points] }) }]
      : []
  );
  return plainFragmentSource(known, connectors);
}

/**
 * The fragment of blocks `ids` on the page's board, named by `board`.
 */
export function sceneFragment(
  blocks: readonly SceneBlock[],
  connectors: readonly SceneConnector[],
  ids: readonly string[],
  board: string | null,
): FragmentResult {
  return fragmentOf(sceneFragmentSource(blocks, connectors), ids, board);
}
