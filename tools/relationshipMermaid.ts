/**
 * @module
 *
 * The Mermaid writer of the relationship format measurement (#1262): a board's relationships as
 * valid Mermaid flowchart text, a read format only (no board is ever made from Mermaid). Each
 * block gets a short local alias, declared once with its label inside its frame's `subgraph`
 * before any edge; the edges follow as chains and fan-outs (`a --> b & c`), with `-.->` for a
 * dashed arrow, `<-->` for two arrows, `---` for a plain line and `-->|"label"|` for a label.
 * `%%` comment lines carry the board's id and version and the table from alias to block id.
 *
 * ```mermaid
 * flowchart LR
 *   GRAPH["relationship graph"] --> ALIASES["aliases in reading order"]
 *   ALIASES --> NODES["subgraphs and nodes"]
 *   GRAPH --> RUNS["linkRuns"] --> EDGES["edge statements"]
 *   NODES --> TEXT["flowchart text"]
 *   EDGES --> TEXT
 * ```
 */
import {
  type BlockNesting,
  type GraphBlock,
  nestingOf,
  oneLine,
  type RelationshipGraph,
} from "./relationshipGraph.ts";
import { type LinkRun, linkRuns, type RunLook } from "./relationshipRuns.ts";

/**
 * The letters an alias may start with: never `o` or `x`, which after a link would read as a
 * circle or cross end (`a --o b`).
 */
const FIRST_LETTERS = "abcdefghijklmnpqrstuvwyz";

/**
 * The characters an alias continues with.
 */
const LATER_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Words Mermaid reads as keywords in a flowchart, compared in lower case, which no alias may be.
 */
const RESERVED = new Set([
  "end",
  "graph",
  "flowchart",
  "subgraph",
  "style",
  "class",
  "classdef",
  "click",
  "linkstyle",
  "call",
  "href",
  "direction",
  "default",
  "interpolate",
  "tb",
  "td",
  "bt",
  "rl",
  "lr",
]);

/**
 * The alias at place `index` of the endless list a1, b1, ... skipping reserved words: one
 * letter for the first 24, then a letter and as many later characters as it takes.
 */
function aliasAt(index: number): string {
  let rest = index;
  let alias = FIRST_LETTERS.charAt(rest % FIRST_LETTERS.length);
  rest = Math.floor(rest / FIRST_LETTERS.length);
  while (rest > 0) {
    rest -= 1;
    alias += LATER_LETTERS.charAt(rest % LATER_LETTERS.length);
    rest = Math.floor(rest / LATER_LETTERS.length);
  }
  return alias;
}

/**
 * Hands out aliases in order, skipping the reserved words.
 */
export function mermaidAliases(ids: readonly string[]): Map<string, string> {
  const aliases = new Map<string, string>();
  let next = 0;
  for (const id of ids) {
    let alias = aliasAt(next++);
    while (RESERVED.has(alias)) alias = aliasAt(next++);
    aliases.set(id, alias);
  }
  return aliases;
}

/**
 * `text` as the inside of a quoted Mermaid string, on one line: the characters that would end it
 * or start an entity or a Markdown string are written as entity codes, and an empty text as one
 * space.
 */
export function mermaidText(text: string): string {
  const flat = oneLine(text);
  if (flat === "") return " ";
  return flat.replace(/[#"|`\\]/gu, (character) => `#${character.codePointAt(0) ?? 0};`);
}

/**
 * The opening and closing marks of a node of each kind, so the kind reads from the shape.
 */
function nodeMarks(block: GraphBlock): readonly [string, string] {
  if (block.kind === "note") return ["[[", "]]"];
  if (block.kind === "shape") return ["([", "])"];
  return ["[", "]"];
}

/**
 * The lines declaring `blocks` and, inside each container's subgraph, the blocks it holds.
 */
function nodeLines(
  blocks: readonly GraphBlock[],
  nesting: BlockNesting,
  aliases: ReadonlyMap<string, string>,
  indent: string,
): string[] {
  const lines: string[] = [];
  for (const block of blocks) {
    const alias = aliases.get(block.id) ?? "";
    const label = mermaidText(block.label);
    if (nesting.containers.has(block.id)) {
      lines.push(`${indent}subgraph ${alias}["${label}"]`);
      const held = nesting.children.get(block.id) ?? [];
      lines.push(...nodeLines(held, nesting, aliases, `${indent}  `));
      lines.push(`${indent}end`);
      continue;
    }
    const [open, close] = nodeMarks(block);
    lines.push(`${indent}${alias}${open}"${label}"${close}`);
  }
  return lines;
}

/**
 * The link of a look: `-->`, `-.->`, `<-->`, `<-.->`, `---` or `-.-`.
 */
function linkOf(look: RunLook): string {
  const line = look.dashed ? "-.-" : "--";
  if (look.arrows === "both") return `<${line}>`;
  if (look.arrows === "forward") return `${line}>`;
  return look.dashed ? "-.-" : "---";
}

/**
 * The edge statement of one run.
 */
function edgeLine(run: LinkRun, aliases: ReadonlyMap<string, string>): string {
  const name = (id: string): string => aliases.get(id) ?? "";
  const link = linkOf(run.look);
  if (run.kind === "labeled") {
    return `${name(run.from)} ${link}|"${mermaidText(run.label)}"| ${name(run.to)}`;
  }
  return run.steps.map((step) => step.map(name).join(" & ")).join(` ${link} `);
}

/**
 * The `%%` lines mapping aliases to block ids, eight to a line.
 */
function idLines(blocks: readonly GraphBlock[], aliases: ReadonlyMap<string, string>): string[] {
  const pairs = blocks.map((block) => `${aliases.get(block.id) ?? ""}=${block.id}`);
  const lines: string[] = [];
  for (let i = 0; i < pairs.length; i += 8) lines.push(`%% ids ${pairs.slice(i, i + 8).join(" ")}`);
  return lines;
}

/**
 * The block order the formats write: depth first through the frames, as the nodes are declared.
 */
export function readingOrder(nesting: BlockNesting): GraphBlock[] {
  const order: GraphBlock[] = [];
  const visit = (blocks: readonly GraphBlock[]): void => {
    for (const block of blocks) {
      order.push(block);
      visit(nesting.children.get(block.id) ?? []);
    }
  };
  // Containers come first at the top, so every subgraph is declared before the loose blocks.
  visit(nesting.roots.filter((block) => nesting.containers.has(block.id)));
  visit(nesting.roots.filter((block) => !nesting.containers.has(block.id)));
  return order;
}

/**
 * Writes `graph` as Mermaid flowchart text.
 */
export function writeMermaid(graph: RelationshipGraph): string {
  const nesting = nestingOf(graph);
  const order = readingOrder(nesting);
  const aliases = mermaidAliases(order.map((block) => block.id));
  const top = [
    ...nesting.roots.filter((block) => nesting.containers.has(block.id)),
    ...nesting.roots.filter((block) => !nesting.containers.has(block.id)),
  ];
  const free = graph.freeEnds === 0 ? [] : [`%% ${graph.freeEnds} connectors end on a point`];
  return [
    "flowchart LR",
    `%% board ${graph.board} version ${graph.seq}`,
    "%% nodes: [ ] sticky, [[ ]] note, ([ ]) shape; a subgraph is a frame",
    ...free,
    ...idLines(order, aliases),
    ...nodeLines(top, nesting, aliases, ""),
    ...linkRuns(graph).map((run) => edgeLine(run, aliases)),
    "",
  ].join("\n");
}
