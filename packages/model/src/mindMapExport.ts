/**
 * @module
 * A mind map as Markdown (#1833, mind-map.md section 14): each map of a board is written as a nested
 * list under a heading of its root's words, one item for each node, a level of two spaces of indent
 * under its parent, in the order `board.mindmap.read` gives a map (the nodes of each level across the
 * flow, a two sided map's right side before its left). The list is what `board.mindmap.add` and
 * Paste as mind map read, so exporting a map and pasting its list back gives the same outline, the
 * words kept exactly (emoji, right to left text and look-alike letters), a node's lines of text
 * joined by a space. A loop of lines is walked once and a map holds at most `MAX_EXPORTED_NODES`
 * nodes, so a hostile board cannot make the file endless.
 */
import type { Block } from "./blocks/block.ts";
import type { Connector } from "./boardTypes.ts";

/**
 * The name of the Markdown file that holds a board's mind maps.
 */
export const MIND_MAPS_FILE = "Mind maps";

/**
 * The most nodes of one map written, the most a map may be made with.
 */
export const MAX_EXPORTED_NODES = 2_000;

/**
 * A node's words on one line: its text, else its title, its lines joined by a space and trimmed.
 */
function wordsOf(block: Block): string {
  const own = block.text.trim() !== "" ? block.text : block.title;
  return own.replace(/\s+/g, " ").trim();
}

/**
 * A heading line's words: on one line, a leading `#` escaped so it never reads as a deeper heading.
 */
export function headingText(name: string): string {
  return name.replace(/\s+/g, " ").replace(/^#/, "\\#");
}

/**
 * The nodes under `root` in reading order, with each one's level, a loop of lines walked once.
 */
function nodesOf(
  root: Block,
  blocks: ReadonlyMap<string, Block>,
  out: ReadonlyMap<string, readonly string[]>,
): { readonly block: Block; readonly level: number }[] {
  const layout = root.style.mapLayout;
  const down = layout === "down_tree" || layout === "down_elbows";
  const twoSided = layout === "two_sided" || layout === "two_sided_colorful";
  const nodes: { block: Block; level: number }[] = [];
  const visited = new Set<string>();
  const walk = (block: Block, level: number) => {
    if (visited.has(block.id) || nodes.length >= MAX_EXPORTED_NODES) return;
    visited.add(block.id);
    nodes.push({ block, level });
    const children = (out.get(block.id) ?? []).flatMap((id) => blocks.get(id) ?? []);
    // The two sided layouts put the root's children on both sides: the right side, then the left.
    const sided = block.id === root.id && twoSided;
    const side = (one: Block) => one.x > root.x ? 0 : 1;
    children.sort((one, other) =>
      (sided ? side(one) - side(other) : 0) ||
      (down ? one.x - other.x || one.y - other.y : one.y - other.y || one.x - other.x)
    );
    for (const child of children) walk(child, level + 1);
  };
  walk(root, 0);
  return nodes;
}

/**
 * The Markdown of every mind map on a board: for each root, a heading of its words and its nested
 * list, the maps in board order from top left to bottom right; empty when the board has none. A
 * node with no words is written as an empty item.
 */
export function mindMapsBody(
  blocks: readonly Block[],
  connectors: readonly Connector[],
): string {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const out = new Map<string, string[]>();
  for (const line of connectors) {
    if (typeof line.from !== "string" || typeof line.to !== "string" || line.from === line.to) {
      continue;
    }
    out.set(line.from, [...out.get(line.from) ?? [], line.to]);
  }
  const roots = blocks.filter((block) => block.style.mapRoot === true)
    .toSorted((one, other) => one.y - other.y || one.x - other.x);
  return roots.map((root) => {
    const items = nodesOf(root, byId, out).map(({ block, level }) =>
      `${"  ".repeat(level)}- ${wordsOf(block)}`.trimEnd()
    );
    const name = wordsOf(root);
    return `## ${headingText(name === "" ? root.id : name)}\n\n${items.join("\n")}\n`;
  }).join("\n");
}

/**
 * The files a board's mind maps make: one Markdown file, named by `safeName`, or none when the board
 * has no map.
 */
export function mindMapFiles(
  blocks: readonly Block[],
  connectors: readonly Connector[],
  safeName: (name: string) => string,
): { readonly name: string; readonly text: string }[] {
  const body = mindMapsBody(blocks, connectors);
  if (body === "") return [];
  return [{
    name: safeName(MIND_MAPS_FILE),
    text: `# ${MIND_MAPS_FILE}\n\n${body}`.toWellFormed(),
  }];
}
