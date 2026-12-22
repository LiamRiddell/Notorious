/**
 * @module
 * The boards a vault knows, as a board link reads them (ADR-0072): every board in its tree with
 * the project it sits in, and every board in Recently deleted with the project it sat in. A card
 * stores only its target's document id; its name, its project and whether it still exists are
 * read from here whenever an agent reads the card or the board is exported.
 *
 * ```mermaid
 * flowchart LR
 *   TREE["Vault tree entries"] --> BOARDS["VaultBoards: by document id"]
 *   REMOVED["Kept removals: Recently deleted"] --> BOARDS
 *   BOARDS --> READ["board.block.read: targetName, targetProject, targetState"]
 *   BOARDS --> EXPORT["Exports: the linked board's file"]
 * ```
 */
import { type TreeEntry, type VaultBoard, type VaultBoards, vaultBoardsOf } from "@notorious/model";
import type { Removal } from "./removals.ts";

/**
 * A board of the vault by its document id, as `vaultBoardsOf` takes it.
 */
type ListedBoard = { readonly id: string } & VaultBoard;

/**
 * The name of the project an entry sits in: its parent's, when the parent is a project, or null
 * at the top of the vault.
 */
function projectOf(
  parent: string | null,
  ...places: readonly ReadonlyMap<string, { readonly kind: string; readonly name: string }>[]
): string | null {
  if (parent === null) return null;
  for (const place of places) {
    const entry = place.get(parent);
    if (entry !== undefined) return entry.kind === "project" ? entry.name : null;
  }
  return null;
}

/**
 * The boards of a vault from its tree and its kept removals. A board both in the tree and in a
 * removal (restored, then removed again elsewhere) reads as the tree has it.
 */
export function vaultBoardsFromTree(
  entries: readonly TreeEntry[],
  removals: readonly Removal[] = [],
): VaultBoards {
  const tree = new Map(entries.map((entry) => [entry.id, entry]));
  const listed: ListedBoard[] = [];
  for (const entry of entries) {
    if (entry.kind !== "board" || entry.documentId === null) continue;
    listed.push({
      id: entry.documentId,
      name: entry.name,
      project: projectOf(entry.parent, tree),
      deleted: false,
    });
  }
  for (const removal of removals) {
    const kept = new Map(removal.entries.map((entry) => [entry.key, entry]));
    for (const entry of removal.entries) {
      if (entry.kind !== "board" || entry.documentId === null) continue;
      // The entry a removal took sat where the removal says; those inside it, in their parent.
      const parent = entry.parent ?? removal.parent;
      listed.push({
        id: entry.documentId,
        name: entry.name,
        project: projectOf(parent, kept, tree),
        deleted: true,
      });
    }
  }
  return vaultBoardsOf(listed);
}
