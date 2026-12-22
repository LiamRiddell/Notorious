/**
 * @module
 * Reading a mind map (#166, ADR-0230): a tree of the board's own blocks and elbowed lines, a
 * node's parent the block whose line comes into it and its children the blocks its lines go to,
 * and the gaps between levels and siblings. The page's editor reads a node's parent and children
 * when Tab or Enter is typed in a node, and the story harness lays a map out with them, so they
 * are the core's; `board.mindmap.child` and `board.mindmap.sibling`, which add the nodes, are the
 * connectors plugin's (`@notorious/plugin-connectors`, ADR-0394).
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["Root"] -->|"Tab: board.mindmap.child"| A["A"]
 *   A -.->|"Enter: board.mindmap.sibling"| B["B, below A"]
 *   ROOT --> B
 * ```
 */

/**
 * The gap between a node and its children, in board units.
 */
export const MAP_LEVEL_GAP = 80;

/**
 * The gap between siblings, in board units.
 */
export const MAP_SIBLING_GAP = 16;

/**
 * The most nodes a map may have for Tab or Enter to lay it out (#1832, ADR-0520). Reading a map
 * costs about 100 microseconds a node, so 100 nodes cost about 10 ms, under the keystroke's 16 ms
 * (150 cost 14 to 16, 200 cost 18 to 19 on a solo reading); a larger map
 * keeps the place the key gave the node, clear of every block, and Arrange lays it out.
 */
export const MOST_TYPED_NODES = 100;

/**
 * How many levels up from a node a key looks for the map's root: the scene's own walk
 * (`MAP_DEPTH` in the canvas) is as deep, so a node the page treats as a map's is one the key finds
 * the root of, and a long chain of lines costs a bounded walk.
 */
export const MOST_TYPED_DEPTH = 64;

/**
 * What a key does to a node of a mind map: adds a child (Tab) or a sibling (Enter), or moves the
 * node up a level (Shift+Tab, #1832).
 */
export type MapRelation = "child" | "sibling" | "promote";

/**
 * The ends of a line, as the board and the canvas's scene both hold them: a block's id, or a
 * point for a free end.
 */
export interface MapLine {
  readonly from: unknown;
  readonly to: unknown;
}

/**
 * The parent of node `id` among `lines`, the lines with an end on it: the block the first line
 * coming into it starts from, or null for a root or a block with none.
 */
export function mapParent(lines: Iterable<MapLine>, id: string): string | null {
  for (const connector of lines) {
    if (connector.to === id && typeof connector.from === "string" && connector.from !== id) {
      return connector.from;
    }
  }
  return null;
}

/**
 * The children of node `id` among `lines`: the blocks its lines go to, in the order of those
 * lines.
 */
export function mapChildren(lines: Iterable<MapLine>, id: string): string[] {
  const children: string[] = [];
  for (const connector of lines) {
    const to = connector.to;
    if (connector.from === id && typeof to === "string" && to !== id && !children.includes(to)) {
      children.push(to);
    }
  }
  return children;
}
