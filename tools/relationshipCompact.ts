/**
 * @module
 *
 * The compact writer of the relationship format measurement (#1262): the densest form of a
 * board's relationships a reader can still follow, with a three-line legend at its top. Each
 * block is one line, `alias kind label`; a frame opens with `[alias label` and closes with `]`.
 * Links follow as chains and fan-outs, `a>b,c` and `a>b>c`, with `.>` for a dashed arrow, `<>`
 * for two arrows, `-` for a plain line and `a>b:words` for a label. The last line maps every
 * alias to its block id.
 *
 * ```mermaid
 * flowchart LR
 *   GRAPH["relationship graph"] --> LEGEND["three-line legend"]
 *   GRAPH --> BLOCKS["block lines, frames bracketed"]
 *   GRAPH --> RUNS["linkRuns"] --> LINKS["link lines"]
 *   GRAPH --> IDS["alias to id line"]
 * ```
 */
import type { BlockKind } from "@notorious/protocol";
import {
  type BlockNesting,
  type GraphBlock,
  nestingOf,
  oneLine,
  type RelationshipGraph,
} from "./relationshipGraph.ts";
import { readingOrder } from "./relationshipMermaid.ts";
import { type LinkRun, linkRuns, type RunLook } from "./relationshipRuns.ts";

/**
 * The one letter each kind is written with.
 */
const KIND_LETTERS: Readonly<Record<BlockKind, string>> = Object.freeze({
  note: "n",
  sticky: "s",
  frame: "f",
  boardLink: "b",
  shape: "h",
  textBlock: "t",
  stroke: "d",
  image: "i",
  group: "g",
  linkCard: "l",
  stamp: "m",
  table: "a",
  mermaid: "r",
});

/**
 * The legend every compact text starts with, for a board and its version.
 */
function legend(graph: RelationshipGraph): string[] {
  return [
    `%board ${graph.board} v${graph.seq}. Block lines are "alias kind label", kind s sticky, ` +
    `n note, h shape, t text, i image, l link; "[alias title" opens a frame, "]" closes it.`,
    "%Links: a>b,c is a to b and a to c; a>b>c is a chain; a>b:words has a label. " +
    "> arrow, <> arrows both ways, - no arrow, a leading . is dashed (.> .<> .-).",
    '%The last line, "@alias=id ...", gives each alias its block id.',
  ];
}

/**
 * The alias of the block at `index` in reading order: the index in base 36.
 */
export function compactAlias(index: number): string {
  return index.toString(36);
}

/**
 * The lines of `blocks` and, between brackets, what each container holds.
 */
function blockLines(
  blocks: readonly GraphBlock[],
  nesting: BlockNesting,
  aliases: ReadonlyMap<string, string>,
): string[] {
  const lines: string[] = [];
  for (const block of blocks) {
    const alias = aliases.get(block.id) ?? "";
    if (nesting.containers.has(block.id)) {
      lines.push(`[${alias} ${oneLine(block.label)}`.trimEnd());
      lines.push(...blockLines(nesting.children.get(block.id) ?? [], nesting, aliases));
      lines.push("]");
      continue;
    }
    lines.push(`${alias} ${KIND_LETTERS[block.kind]} ${oneLine(block.label)}`.trimEnd());
  }
  return lines;
}

/**
 * The mark of a look: `>`, `<>` or `-`, after a `.` when it is dashed.
 */
function markOf(look: RunLook): string {
  const mark = look.arrows === "forward" ? ">" : look.arrows === "both" ? "<>" : "-";
  return look.dashed ? `.${mark}` : mark;
}

/**
 * The link line of one run.
 */
function linkLine(run: LinkRun, aliases: ReadonlyMap<string, string>): string {
  const name = (id: string): string => aliases.get(id) ?? "";
  const mark = markOf(run.look);
  if (run.kind === "labeled") {
    return `${name(run.from)}${mark}${name(run.to)}:${oneLine(run.label)}`;
  }
  return run.steps.map((step) => step.map(name).join(",")).join(mark);
}

/**
 * Writes `graph` in the compact form.
 */
export function writeCompact(graph: RelationshipGraph): string {
  const nesting = nestingOf(graph);
  const order = readingOrder(nesting);
  const aliases = new Map(order.map((block, index) => [block.id, compactAlias(index)]));
  const top = [
    ...nesting.roots.filter((block) => nesting.containers.has(block.id)),
    ...nesting.roots.filter((block) => !nesting.containers.has(block.id)),
  ];
  const free = graph.freeEnds === 0 ? [] : [`%${graph.freeEnds} connectors end on a point`];
  const ids = order.map((block) => `${aliases.get(block.id) ?? ""}=${block.id}`).join(" ");
  return [
    ...legend(graph),
    ...free,
    ...blockLines(top, nesting, aliases),
    ...linkRuns(graph).map((run) => linkLine(run, aliases)),
    `@${ids}`,
    "",
  ].join("\n");
}
