/**
 * @module
 *
 * How the Mermaid and compact writers of the relationship format measurement (#1262) fold a
 * board's connectors into as few statements as they can: connectors of one look leaving one
 * block become one fan-out (`a --> b & c`), and a block whose only connector of that look goes
 * on to one block continues a chain (`a --> b --> c`). A labeled connector is one statement of
 * its own. A connector pointing backward is turned around first, so every run reads forward.
 *
 * ```mermaid
 * flowchart LR
 *   LINKS["links"] --> TURN["turn backward links around"]
 *   TURN --> SPLIT{"labeled?"}
 *   SPLIT -->|yes| ONE["one labeled statement"]
 *   SPLIT -->|no| GROUP["group by look and source"]
 *   GROUP --> CHAIN["chains from the heads, fan-outs where a block has several"]
 * ```
 */
import type { GraphLink, RelationshipGraph } from "./relationshipGraph.ts";

/**
 * A connector's look as the runs group it: which ends carry arrows and whether it is dashed.
 */
export interface RunLook {
  /**
   * `forward` for one arrow at the end, `both` for two, `none` for a plain line.
   */
  readonly arrows: "forward" | "both" | "none";
  readonly dashed: boolean;
}

/**
 * Statements of one look: a chain of steps, where `steps[0]` holds the one block it starts from
 * and each later step the blocks the step before leads to.
 */
export interface ChainRun {
  readonly kind: "chain";
  readonly look: RunLook;
  readonly steps: readonly (readonly string[])[];
}

/**
 * One labeled connector.
 */
export interface LabeledRun {
  readonly kind: "labeled";
  readonly look: RunLook;
  readonly from: string;
  readonly to: string;
  readonly label: string;
}

/**
 * One statement a writer writes.
 */
export type LinkRun = ChainRun | LabeledRun;

/**
 * A link turned to read forward: a backward one swaps its ends.
 */
interface ForwardLink {
  readonly from: string;
  readonly to: string;
  readonly look: RunLook;
  readonly label: string;
}

/**
 * The link `link` turned to read forward.
 */
function forward(link: GraphLink): ForwardLink {
  const backward = link.direction === "backward";
  const arrows = link.direction === "both"
    ? "both"
    : link.direction === "none"
    ? "none"
    : "forward";
  return {
    from: backward ? link.to : link.from,
    to: backward ? link.from : link.to,
    look: { arrows, dashed: link.dashed },
    label: link.label,
  };
}

/**
 * The key a look groups by.
 */
function lookKey(look: RunLook): string {
  return `${look.arrows}${look.dashed ? " dashed" : ""}`;
}

/**
 * The chains of one look's unlabeled links, `targets` mapping each source to the blocks it
 * leads to in link order: first from every source nothing of this look leads into, then from
 * the sources a cycle left.
 */
function chainsOf(look: RunLook, targets: ReadonlyMap<string, readonly string[]>): ChainRun[] {
  const entered = new Set([...targets.values()].flat());
  const sources = [...targets.keys()];
  const ordered = [
    ...sources.filter((source) => !entered.has(source)),
    ...sources.filter((source) => entered.has(source)),
  ];
  const done = new Set<string>();
  const runs: ChainRun[] = [];
  for (const source of ordered) {
    if (done.has(source)) continue;
    const steps: string[][] = [[source]];
    let current: string | undefined = source;
    // Follow the chain while the block reached has links of this look not yet written.
    while (current !== undefined && !done.has(current)) {
      const next: readonly string[] | undefined = targets.get(current);
      if (next === undefined) break;
      done.add(current);
      steps.push([...next]);
      current = next.length === 1 ? next[0] : undefined;
    }
    runs.push({ kind: "chain", look, steps });
  }
  return runs;
}

/**
 * The statements that write every link of `graph`: the chains and fan-outs of each look in the
 * order the looks first appear, then each labeled link.
 */
export function linkRuns(graph: RelationshipGraph): LinkRun[] {
  const looks = new Map<string, { look: RunLook; targets: Map<string, string[]> }>();
  const labeled: LabeledRun[] = [];
  for (const link of graph.links.map(forward)) {
    if (link.label !== "") {
      labeled.push({ kind: "labeled", ...link });
      continue;
    }
    const key = lookKey(link.look);
    const group = looks.get(key) ?? { look: link.look, targets: new Map<string, string[]>() };
    looks.set(key, group);
    const list = group.targets.get(link.from) ?? [];
    list.push(link.to);
    group.targets.set(link.from, list);
  }
  const chains = [...looks.values()].flatMap((group) => chainsOf(group.look, group.targets));
  return [...chains, ...labeled];
}
