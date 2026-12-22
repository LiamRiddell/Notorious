/**
 * @module
 * The menu's fold rows (#550, ADR-0139): Collapse flow folds away the blocks only a flow from the
 * selected blocks reaches, and Expand flow shows them again, each as one change through
 * `board.block.fold`. Collapse flow names only the selected blocks a flow leaves for another
 * block and that are not folded yet, so it never asks the board for a fold it would refuse;
 * Expand flow names the folded ones. A selection with neither offers no row.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected blocks, unlocked"] --> FOLDED{"Any folded?"}
 *   FOLDED -->|"yes"| EXPAND["Expand flow: fold false"]
 *   SELECTION --> LEADS{"Any leading on, not folded?"}
 *   LEADS -->|"yes"| COLLAPSE["Collapse flow: fold true"]
 * ```
 */
import { translate } from "./shared/worded.ts";
import type { MenuRow, SceneBlock } from "./shared/contract.ts";

/**
 * The fold rows for `blocks`, the unlocked selected blocks: Collapse flow for those `leadsOn`
 * says a flow leaves for another block and that are not folded, then Expand flow for those
 * folded. None without `leadsOn`, which the canvas answers.
 */
export function foldRows(
  blocks: readonly SceneBlock[],
  leadsOn: ((id: string) => boolean) | undefined,
): MenuRow[] {
  if (leadsOn === undefined) return [];
  // A block folds only when a flow leaves it and it is not folded yet, so the board never refuses.
  const folding = blocks.filter((block) => block.folded !== true && leadsOn(block.id));
  const unfolding = blocks.filter((block) => block.folded === true);
  const rows: MenuRow[] = [];
  if (folding.length > 0) {
    rows.push({
      id: "fold",
      label: translate("fold.collapse"),
      icon: "list-tree",
      does: {
        command: "board.block.fold",
        input: { ids: folding.map((block) => block.id), folded: true },
      },
    });
  }
  // A mixed selection offers both: each row names only the blocks it changes.
  if (unfolding.length > 0) {
    rows.push({
      id: "unfold",
      label: translate("fold.expand"),
      icon: "list-tree",
      does: {
        command: "board.block.fold",
        input: { ids: unfolding.map((block) => block.id), folded: false },
      },
    });
  }
  return rows;
}
