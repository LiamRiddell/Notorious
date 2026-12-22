/**
 * @module
 * Why a selection cannot be grouped (#188, ADR-0126), in the reference whiteboard's words: the
 * selection's right-click menu dims its Group row with the reason, and the groups plugin's Ctrl+G
 * and Group say it before anything is sent (ADR-0392). It stays the core's because the shared
 * selection menu reads it; it reads only the selection as drawn, never a plugin.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["selected ids"] --> FEW{"fewer than 2 on the board?"}
 *   FEW -->|"yes"| QUIET["'' : nothing to say"]
 *   FEW -->|"no"| RULES{"a frame, a lock, two frames?"}
 *   RULES -->|"yes"| WORDS["the reason"]
 *   RULES -->|"no"| NULL["null: may be grouped"]
 * ```
 */
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";

/**
 * What the status line says when a selected block is locked in place.
 */
export const LOCKED_GROUP = "Unlock items before grouping";

/**
 * What the status line says when a frame is selected.
 */
export const FRAME_GROUP = "Frames can't be grouped";

/**
 * What the status line says when the selected blocks sit in different frames.
 */
export const SPLIT_GROUP = "Items in different frames can't be grouped";

/**
 * Why the blocks `ids` cannot be grouped, in the words the status line says, or null when they
 * can: two or more blocks on the board, none a frame or locked, all in one frame or none. An empty
 * reason means fewer than two blocks, when there is nothing to say.
 */
export function groupRefusal(
  ids: readonly string[],
  block: (id: string) => SceneBlock | undefined,
): string | null {
  const blocks = ids.flatMap((id) => block(id) ?? []);
  if (blocks.length < 2) return "";
  if (blocks.some((each) => blockDefinition(each.kind)?.canContain === true)) return FRAME_GROUP;
  if (blocks.some((each) => each.locked === true)) return LOCKED_GROUP;
  const parent = blocks[0]?.parent ?? null;
  if (blocks.some((each) => each.parent !== parent)) return SPLIT_GROUP;
  return null;
}
