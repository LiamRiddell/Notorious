/**
 * @module
 * History and restore across documents by causality, never by time (ADR-0404 §5, #1673). A board's
 * history lists its index changes; a change that was the index half of a command that wrote
 * content documents first shows those documents' halves in the same item, matched by the `group`
 * every half's commit names. A restore of the board to one of its changes picks, for each content
 * document its history names, the version the index was made against at that point (`deps`), so a
 * command's two halves always restore together, however far apart their commit times read. A
 * content document another board shows is left as it is unless the person chose it, and the plan
 * names those boards.
 *
 * ```mermaid
 * flowchart LR
 *   INDEX["index changes up to the point"] -->|"deps of each linked change"| LATEST["each document's version then"]
 *   LATER["groups after the point"] -->|"the change before its half"| BEFORE["a document only later changes name"]
 *   LATEST & BEFORE --> PLAN["the plan"]
 *   SHOWN["shown on other boards, not chosen"] --> LEFT["left as it is, boards named"]
 * ```
 */
import type { CrdtChange } from "@notorious/model";
import type { GroupDep } from "@notorious/protocol/documentGroup";
import { readCommitGroup } from "./commitMessage.ts";

/**
 * One document's changes, in the causal order `CrdtDocument.changes` lists them.
 */
export interface DocumentChanges {
  readonly document: string;
  readonly changes: readonly CrdtChange[];
}

/**
 * One content half shown with the index change it belongs to.
 */
export interface HistoryPart {
  readonly document: string;
  readonly frontier: string;
}

/**
 * One item of a board's history: an index change and, when it was one half of a command that
 * wrote several documents, the command's group and its content halves.
 */
export interface HistoryItem {
  readonly change: CrdtChange;
  readonly group: string | null;
  readonly parts: readonly HistoryPart[];
}

/**
 * The board's history grouped by group: one item per index change, in its order, each linked
 * change carrying the content halves of its group. A content change in no group, or in a group no
 * index change names (rolled back, or still to land), is the content document's own history and
 * not an item here. Times are carried for showing only; nothing is ordered or matched by them.
 */
export function groupedHistory(
  index: DocumentChanges,
  contents: readonly DocumentChanges[],
): HistoryItem[] {
  const parts = new Map<string, HistoryPart[]>();
  for (const { document, changes } of contents) {
    for (const change of changes) {
      const group = readCommitGroup(change.message)?.group;
      if (group === undefined) continue;
      const list = parts.get(group) ?? [];
      list.push({ document, frontier: change.frontier });
      parts.set(group, list);
    }
  }
  return index.changes.map((change) => {
    const group = readCommitGroup(change.message)?.group ?? null;
    return { change, group, parts: group === null ? [] : parts.get(group) ?? [] };
  });
}

/**
 * Which content documents a restore leaves as they are, and the other boards that show each.
 */
export interface LeftDocument {
  readonly document: string;
  readonly boards: readonly string[];
}

/**
 * How to restore a board and its content to one point: the index change, each content document's
 * frontiers then (empty for before its first change), and the documents left as they are.
 */
export interface CausalRestore {
  readonly point: string;
  readonly documents: readonly GroupDep[];
  readonly left: readonly LeftDocument[];
}

/**
 * Who else shows each content document, and which of them the person chose to restore too.
 */
export interface RestoreChoice {
  readonly shownElsewhere: ReadonlyMap<string, readonly string[]>;
  readonly chosen: ReadonlySet<string>;
}

/**
 * The causally consistent restore of the board `index` describes to its change ending at `point`,
 * or null when no change of it ends there. Each content document a linked change names goes back
 * to the version the last linked change up to the point was made against; one named only by later
 * changes goes back to just before its first half of them. A document another board shows stays as
 * it is unless chosen.
 */
export function causalRestore(
  index: DocumentChanges,
  point: string,
  contents: readonly DocumentChanges[],
  choice: RestoreChoice,
): CausalRestore | null {
  const at = index.changes.findIndex((change) => change.frontier === point);
  if (at < 0) return null;
  const then = new Map<string, string[]>();
  const later = new Set<string>();
  index.changes.forEach((change, position) => {
    const link = readCommitGroup(change.message);
    if (link === null) return;
    if (position > at) {
      later.add(link.group);
      return;
    }
    for (const dep of link.deps) then.set(dep.document, dep.version);
  });
  const documents: GroupDep[] = [];
  const left: LeftDocument[] = [];
  for (const { document, changes } of contents) {
    const version = then.get(document) ?? beforeLater(changes, later);
    if (version === null) continue;
    const boards = choice.shownElsewhere.get(document) ?? [];
    if (boards.length > 0 && !choice.chosen.has(document)) left.push({ document, boards });
    else documents.push({ document, version });
  }
  return { point, documents, left };
}

/**
 * The frontier just before the first change of `changes` that is a half of one of `later`, as a
 * version (empty for before every change), or null when none is.
 */
function beforeLater(changes: readonly CrdtChange[], later: ReadonlySet<string>): string[] | null {
  const first = changes.findIndex((change) => {
    const group = readCommitGroup(change.message)?.group;
    return group !== undefined && later.has(group);
  });
  if (first < 0) return null;
  const before = changes[first - 1];
  return before === undefined ? [] : [before.frontier];
}
