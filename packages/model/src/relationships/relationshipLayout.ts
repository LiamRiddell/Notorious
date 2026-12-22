/**
 * @module
 *
 * Writes a planned relationship answer as Mermaid flowchart lines (ADR-0320): every block shown,
 * inside the subgraphs of the frames and groups holding it, then every connector between two of
 * them. A frame folded to keep the text inside its budget is one node, `f{{"Partners (folded, 120
 * blocks)"}}`, and the connectors between it and the rest merge into one edge each way labeled
 * with their count. Each line is the one the index keeps for its block or connector, so a read is
 * a join of lines.
 *
 * ```mermaid
 * flowchart LR
 *   PLAN["shown, folded, links"] --> TREE["subgraphs, depth first"]
 *   PLAN --> REP["each end's block, or the folded frame holding it"]
 *   REP --> EDGES["edge lines; merged edges with counts"]
 *   TREE --> LINES["lines"]
 *   EDGES --> LINES
 * ```
 */
import type { FoldedFrame, RelationshipQuery } from "@notorious/protocol";
import type { IndexedBlock, RelationshipIndex } from "./relationshipIndex.ts";
import { isContainer } from "./relationshipRegion.ts";
import { geometryLine, mermaidText, type RelationshipDetail } from "./relationshipText.ts";

/**
 * What one answer writes: the blocks shown, the frames among them folded into one node, and the
 * connectors to draw.
 */
export interface Plan {
  /**
   * The blocks written, frames and groups holding them included, and none inside a folded one.
   */
  readonly shown: ReadonlySet<string>;
  readonly folded: ReadonlySet<string>;
  /**
   * The connectors whose two blocks the answer covers.
   */
  readonly links: readonly string[];
  /**
   * How many blocks each folded frame holds among those answered.
   */
  readonly foldedCounts: ReadonlyMap<string, number>;
}

/**
 * Lines written, with the alias of every block and connector they name.
 */
export interface Written {
  readonly nodes: string[];
  readonly edges: string[];
  readonly named: Map<string, string>;
  readonly folded: FoldedFrame[];
}

/**
 * The line a folded frame is written as.
 */
export function foldedLine(block: IndexedBlock, count: number): string {
  const title = block.label === "" ? block.kind : block.label;
  return `${block.alias}{{"${mermaidText(title)} (folded, ${count} blocks)"}}`;
}

/**
 * The shown blocks under each holder, the top of the board under null, in the order shown.
 */
function shownChildren(
  index: RelationshipIndex,
  shown: ReadonlySet<string>,
): Map<string | null, string[]> {
  const children = new Map<string | null, string[]>();
  for (const id of shown) {
    const parent = index.block(id)?.parent ?? null;
    const holder = parent !== null && shown.has(parent) ? parent : null;
    const list = children.get(holder);
    if (list === undefined) children.set(holder, [id]);
    else list.push(id);
  }
  return children;
}

/**
 * The lines declaring one shown block: a node, a folded frame, or the opening of a subgraph.
 */
function declare(
  index: RelationshipIndex,
  block: IndexedBlock,
  plan: Plan,
  detail: RelationshipDetail,
): string {
  if (plan.folded.has(block.id)) return foldedLine(block, plan.foldedCounts.get(block.id) ?? 0);
  return index.blockLine(block.id, detail);
}

/**
 * The node lines of `plan`: subgraphs before loose blocks at each level, depth first, with a
 * geometry line after each block at that detail. Written with a stack, so a hostile nesting of
 * frames cannot run the call stack out.
 */
export function nodeLines(
  index: RelationshipIndex,
  plan: Plan,
  detail: RelationshipDetail,
  named: Map<string, string>,
): string[] {
  const children = shownChildren(index, plan.shown);
  const isOpen = (id: string): boolean => !plan.folded.has(id) && isContainer(index, id);
  const ordered = (ids: readonly string[]): string[] => [
    ...ids.filter(isOpen),
    ...ids.filter((id) => !isOpen(id)),
  ];
  const lines: string[] = [];
  const stack: (string | null)[] = ordered(children.get(null) ?? []).reverse();
  // A null on the stack closes the subgraph opened before it.
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    if (at === null) {
      lines.push("end");
      continue;
    }
    const block = index.block(at);
    if (block === undefined) continue;
    const open = isOpen(at);
    lines.push(declare(index, block, plan, detail));
    named.set(block.alias, block.id);
    if (detail === "geometry") lines.push(geometryLine(block.alias, block));
    if (!open) continue;
    stack.push(null, ...ordered(children.get(at) ?? []).reverse());
  }
  return lines;
}

/**
 * The block an end is drawn at: the block itself while it is shown, or the folded frame holding
 * it, or null when neither is written.
 */
export function drawnAt(
  index: RelationshipIndex,
  id: string,
  plan: Plan,
  cache: Map<string, string | null>,
): string | null {
  const known = cache.get(id);
  if (known !== undefined) return known;
  let drawn: string | null = plan.shown.has(id) && !plan.folded.has(id) ? id : null;
  if (plan.folded.has(id)) drawn = id;
  let parent = index.block(id)?.parent ?? null;
  const seen = new Set<string>([id]);
  // The outermost folded frame holding the block takes its place.
  while (parent !== null && !seen.has(parent)) {
    seen.add(parent);
    if (plan.folded.has(parent)) drawn = parent;
    parent = index.block(parent)?.parent ?? null;
  }
  cache.set(id, drawn);
  return drawn;
}

/**
 * The edge lines of `plan`: each connector between two shown blocks as its own line, and those
 * reaching a folded frame merged into one line per pair, labeled with their count.
 */
export function edgeLines(
  index: RelationshipIndex,
  plan: Plan,
  query: RelationshipQuery,
  named: Map<string, string>,
): string[] {
  const lines: string[] = [];
  const merged = new Map<string, { from: string; to: string; count: number }>();
  const cache = new Map<string, string | null>();
  for (const id of plan.links) {
    const connector = index.connector(id);
    if (connector === undefined || connector.alias === null) continue;
    if (connector.from === null || connector.to === null) continue;
    const backward = connector.direction === "backward";
    const from = drawnAt(index, backward ? connector.to : connector.from, plan, cache);
    const to = drawnAt(index, backward ? connector.from : connector.to, plan, cache);
    if (from === null || to === null) continue;
    const folds = plan.folded.has(from) || plan.folded.has(to);
    if (!folds) {
      lines.push(index.linkLine(id, query.detail));
      named.set(connector.alias, id);
      continue;
    }
    // Inside one folded frame the connector is part of what folded.
    if (from === to) continue;
    const key = `${from} ${to}`;
    const entry = merged.get(key) ?? { from, to, count: 0 };
    entry.count += 1;
    merged.set(key, entry);
  }
  for (const { from, to, count } of merged.values()) {
    const word = count === 1 ? "connector" : "connectors";
    lines.push(`${aliasOf(index, from)} -->|"${count} ${word}"| ${aliasOf(index, to)}`);
  }
  return lines;
}

/**
 * The alias of block `id`, or empty for none.
 */
function aliasOf(index: RelationshipIndex, id: string): string {
  return index.block(id)?.alias ?? "";
}
