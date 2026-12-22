/**
 * @module
 *
 * Answers a relationship read from a board's relationship index (ADR-0320): Mermaid flowchart
 * text of the blocks the query names, the frames holding them as subgraphs and the connectors
 * between them, inside the query's token budget, with a map from each alias to its id beside the
 * text, never in it. With `since`, only the lines that changed after that version and `%% removed`
 * lines for what went, when the index can tell; else the answer is whole and says so.
 *
 * ```mermaid
 * flowchart LR
 *   QUERY["query"] --> REGION["blocks answered"]
 *   REGION --> SINCE{"since, and the index can tell?"}
 *   SINCE -->|"yes"| DELTA["changed lines, removed aliases"]
 *   SINCE -->|"no"| PLAN["fold frames, then leave out the farthest blocks"]
 *   PLAN --> TEXT["text and ids"]
 *   DELTA --> TEXT
 * ```
 */
import type { FoldedFrame, RelationshipQuery, RelationshipSection } from "@notorious/protocol";
import type { RelationshipIndex } from "./relationshipIndex.ts";
import { blockCharacters, chooseFolds } from "./relationshipFolding.ts";
import { edgeLines, nodeLines, type Plan } from "./relationshipLayout.ts";
import {
  heldBy,
  holdersOf,
  linksAmong,
  type Region,
  regionOf,
  withHolders,
} from "./relationshipRegion.ts";

/**
 * The characters a token of the text takes, as the budget estimates it: measured on this text
 * for the relationship format boards of 100, 1,000 and 10,000 blocks (2.96 to 3.25 characters a
 * token, tools/relationshipFormats.ts), and set below the least of them so the estimate errs
 * toward more tokens.
 */
export const CHARACTERS_PER_TOKEN = 2.8;

/**
 * The characters set aside for the line saying what was folded and left out.
 */
const NOTE_CHARACTERS = 120;

/**
 * The characters a connector's line takes, about, as a cut counts what leaving a block out saves.
 */
const LINK_CHARACTERS = 24;

/**
 * How many aliases one `%% removed` line lists.
 */
const REMOVED_PER_LINE = 20;

/**
 * The legend line of every whole answer.
 */
const LEGEND = "%% [ ] sticky or the kind named, [[ ]] note, ([ ]) shape, {{ }} folded frame; " +
  "a subgraph is a frame or group";

/**
 * The lines every answer opens with.
 */
function headerLines(
  index: RelationshipIndex,
  query: RelationshipQuery,
  since: number | null,
): string[] {
  const version = `%% board ${index.board} version ${index.version} detail ${query.detail}`;
  if (since !== null) return ["flowchart LR", `${version} since ${since}`];
  const lines = ["flowchart LR", version, LEGEND];
  if (query.focus === null) {
    let free = 0;
    for (const connector of index.connectors()) if (connector.state === "free") free += 1;
    if (free > 0) lines.push(`%% ${free} connectors end on a point`);
  }
  return lines;
}

/**
 * The characters `lines` take as text, each with its line break.
 */
function charactersOf(lines: readonly string[]): number {
  let total = 0;
  for (const line of lines) total += line.length + 1;
  return total;
}

/**
 * The ids an answer maps, from the aliases it wrote: every one, those of the focus blocks and the
 * connectors between them, or none.
 */
function idsOf(
  index: RelationshipIndex,
  query: RelationshipQuery,
  region: Region,
  named: ReadonlyMap<string, string>,
): Record<string, string> {
  if (query.ids === "none") return {};
  const ids: Record<string, string> = {};
  for (const [alias, id] of named) {
    if (query.ids === "all" || region.focus.has(id)) {
      ids[alias] = id;
      continue;
    }
    const connector = index.connector(id);
    if (connector === undefined || connector.from === null || connector.to === null) continue;
    if (region.focus.has(connector.from) && region.focus.has(connector.to)) ids[alias] = id;
  }
  return ids;
}

/**
 * The plan for the blocks of `kept`: what shows, which frames fold and how many blocks each
 * folded frame holds.
 */
function planFor(
  index: RelationshipIndex,
  query: RelationshipQuery,
  kept: Region,
  budget: number,
): Plan {
  const shown = withHolders(index, kept.blocks);
  const links = linksAmong(index, kept.blocks, query.focus === null);
  const folded = chooseFolds(index, query, kept, shown, links, budget);
  if (folded.size === 0) return { shown, folded, links, foldedCounts: new Map() };
  const foldedCounts = new Map<string, number>();
  const visible = new Set<string>();
  for (const id of shown) {
    const outer = holdersOf(index, id).filter((holder) => folded.has(holder.id)).pop();
    if (outer === undefined) {
      visible.add(id);
      continue;
    }
    if (kept.blocks.has(id)) foldedCounts.set(outer.id, (foldedCounts.get(outer.id) ?? 0) + 1);
  }
  return { shown: visible, folded, links, foldedCounts };
}

/**
 * One thing a cut can leave out: a block shown on its own, or a folded frame with every block it
 * holds.
 */
interface CutUnit {
  readonly blocks: readonly string[];
  readonly distance: number;
  readonly focus: boolean;
  readonly characters: number;
}

/**
 * What the text of `plan` shows, as units to leave out: every block shown on its own and every
 * folded frame, each with what leaving it out saves as the estimate counts it.
 */
function unitsOf(
  index: RelationshipIndex,
  query: RelationshipQuery,
  kept: Region,
  plan: Plan,
): CutUnit[] {
  const distance = (id: string): number => kept.distance?.get(id) ?? 0;
  const units: CutUnit[] = [];
  for (const id of plan.shown) {
    if (!kept.blocks.has(id)) continue;
    const edges = index.graph.connectedEdges(id).length * LINK_CHARACTERS;
    if (!plan.folded.has(id)) {
      const characters = blockCharacters(index, id, query.detail) + edges;
      units.push({ blocks: [id], distance: distance(id), focus: kept.focus.has(id), characters });
      continue;
    }
    const held = [id, ...heldBy(index, id).filter((block) => kept.blocks.has(block))];
    const nearest = held.reduce((least, block) => Math.min(least, distance(block)), Infinity);
    units.push({ blocks: held, distance: nearest, focus: false, characters: 60 + edges });
  }
  return units;
}

/**
 * `kept` without the units farthest from the focus that free at least `excess` characters as the
 * estimate counts them, and at least one in twenty: those outside the focus first, the farthest
 * of them first and the last shown first among equals, the focus last.
 */
function cut(
  index: RelationshipIndex,
  query: RelationshipQuery,
  kept: Region,
  plan: Plan,
  excess: number,
  total: number,
): Region {
  const units = unitsOf(index, query, kept, plan).reverse();
  units.sort((left, right) =>
    Number(left.focus) - Number(right.focus) || right.distance - left.distance
  );
  // Text is spread fairly evenly over what shows, so at least that share of the units goes.
  const share = Math.ceil(units.length * Math.min(1, excess / Math.max(1, total)));
  const fewest = Math.max(1, Math.ceil(units.length / 20), share);
  const dropped = new Set<string>();
  let freed = 0;
  let count = 0;
  for (const unit of units) {
    if (freed >= excess && count >= fewest) break;
    for (const id of unit.blocks) dropped.add(id);
    freed += unit.characters;
    count += 1;
  }
  // Nothing shown to leave out (only frames holding the focus): the focus goes too.
  if (dropped.size === 0) { for (const id of kept.blocks) dropped.add(id); }
  const blocks = new Set([...kept.blocks].filter((id) => !dropped.has(id)));
  return { ...kept, blocks, focus: new Set([...kept.focus].filter((id) => blocks.has(id))) };
}

/**
 * The answer over every block of `region`, folding frames and then leaving out the blocks
 * farthest from the focus until the text fits its budget.
 */
function wholeAnswer(
  index: RelationshipIndex,
  query: RelationshipQuery,
  region: Region,
  whole: boolean,
): RelationshipSection {
  const header = headerLines(index, query, null);
  const budget = query.budget * CHARACTERS_PER_TOKEN - charactersOf(header) - NOTE_CHARACTERS;
  let kept = region;
  for (;;) {
    const plan = planFor(index, query, kept, budget);
    const named = new Map<string, string>();
    const lines = [...nodeLines(index, plan, query.detail, named)];
    lines.push(...edgeLines(index, plan, query, named));
    const total = charactersOf(lines);
    if (total <= budget || kept.blocks.size === 0) {
      return finish(index, query, region, kept, plan, [...header, ...lines], named, whole);
    }
    kept = cut(index, query, kept, plan, total - budget, total);
  }
}

/**
 * The section for a whole answer, with the line saying what was folded and left out.
 */
function finish(
  index: RelationshipIndex,
  query: RelationshipQuery,
  region: Region,
  kept: Region,
  plan: Plan,
  lines: string[],
  named: ReadonlyMap<string, string>,
  whole: boolean,
): RelationshipSection {
  const omitted = region.blocks.size - kept.blocks.size;
  const folded: FoldedFrame[] = [];
  for (const id of plan.folded) {
    const block = index.block(id);
    if (block === undefined) continue;
    const blocks = plan.foldedCounts.get(id) ?? 0;
    folded.push({ alias: block.alias, id, title: block.label, blocks });
  }
  if (folded.length > 0 || omitted > 0) {
    const note = `%% folded ${folded.length} frames and left out ${omitted} blocks to stay ` +
      `within ${query.budget} tokens; read with a focus to see them`;
    lines.splice(lines.indexOf(LEGEND) + 1, 0, note);
  }
  return {
    version: index.version,
    text: `${lines.join("\n")}\n`,
    ids: idsOf(index, query, kept, named),
    folded,
    omitted,
    missing: [...region.missing],
    ...(whole ? { whole: true } : {}),
  };
}

/**
 * The answer `since` a version: the blocks and connectors of `region` that changed after it, in
 * the subgraphs of the frames holding them, and the aliases of what went; null when that takes
 * more than the budget, so the whole answer, folded to fit, goes instead.
 */
function deltaAnswer(
  index: RelationshipIndex,
  query: RelationshipQuery,
  region: Region,
  since: number,
): RelationshipSection | null {
  const geometry = query.detail === "geometry";
  const changed = [...region.blocks].filter((id) => {
    const block = index.block(id);
    return block !== undefined && (block.changed > since || (geometry && block.moved > since));
  });
  const links = linksAmong(index, region.blocks, query.focus === null)
    .filter((id) => (index.connector(id)?.changed ?? 0) > since);
  const plan: Plan = {
    shown: withHolders(index, changed),
    folded: new Set(),
    links,
    foldedCounts: new Map(),
  };
  const named = new Map<string, string>();
  const lines = [
    ...headerLines(index, query, since),
    ...nodeLines(index, plan, query.detail, named),
  ];
  // A changed connector is written whole, its ends named by the aliases the reader already has,
  // whether or not the blocks at them changed.
  for (const id of links) {
    lines.push(index.linkLine(id, query.detail));
    const alias = index.connector(id)?.alias;
    if (alias !== undefined && alias !== null) named.set(alias, id);
  }
  const removed = index.removedSince(since).map((entry) => entry.alias);
  for (let at = 0; at < removed.length; at += REMOVED_PER_LINE) {
    lines.push(`%% removed ${removed.slice(at, at + REMOVED_PER_LINE).join(" ")}`);
  }
  if (charactersOf(lines) > query.budget * CHARACTERS_PER_TOKEN) return null;
  return {
    version: index.version,
    text: `${lines.join("\n")}\n`,
    ids: idsOf(index, query, region, named),
    folded: [],
    omitted: 0,
    missing: [...region.missing],
  };
}

/**
 * The answer to `query` from `index`, which the caller has caught up with the board.
 */
export function readRelationships(
  index: RelationshipIndex,
  query: RelationshipQuery,
): RelationshipSection {
  const region = regionOf(index, query);
  const since = query.since;
  if (since === undefined) return wholeAnswer(index, query, region, false);
  if (since >= index.answersSince && since <= index.version) {
    const delta = deltaAnswer(index, query, region, since);
    if (delta !== null) return delta;
  }
  return wholeAnswer(index, query, region, true);
}
