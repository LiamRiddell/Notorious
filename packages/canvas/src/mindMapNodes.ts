/**
 * @module
 * Which blocks are a mind map's nodes (#1902, ADR-0423), so the scene shows their plus circles in
 * place of the connection dots: a root, a shape marked `mapRoot`, and every block whose lines in
 * lead back to one. The walk goes up one parent at a time, the block the first line in comes from,
 * and stops at a block seen before, so a map with a cycle in it ends, and after `MAP_DEPTH` steps,
 * so a long chain of lines costs a bounded walk.
 */

/**
 * The lines a scene holds, as the walk reads them: the lines touching a block, and each by id.
 */
export interface MapLines {
  touching(blocks: Iterable<string>): Iterable<string>;
  readonly connectors: ReadonlyMap<string, { readonly from: unknown; readonly to: unknown }>;
}

/**
 * The block the first line into block `id` comes from, its parent in a mind map; none for a block
 * no line from a block comes into.
 */
export function mapParentOf(lines: MapLines, id: string): string | undefined {
  for (const line of lines.touching([id])) {
    const connector = lines.connectors.get(line);
    if (connector?.to === id && typeof connector.from === "string") return connector.from;
  }
  return undefined;
}

/**
 * How many lines up from a block the walk looks for a root: deeper than any map a person types,
 * and a bound on a board's long chains of lines.
 */
export const MAP_DEPTH = 64;

/**
 * Whether the page draws a mind map's nodes as map nodes, with plus circles. The page turns it off
 * while mind maps are held back (ADR-0549), so a stored map's nodes draw and act as ordinary blocks
 * with ordinary connection dots, and no plus circle is a control that does nothing. Only the app's
 * `applyPagePlugins` sets it, through `setMapNodesDrawn`.
 */
let mapNodesDrawn = true;

/**
 * Sets whether the page draws mind map nodes as map nodes (on unless mind maps are held back).
 */
export function setMapNodesDrawn(on: boolean): void {
  mapNodesDrawn = on;
}

/**
 * Whether block `id` is a mind map's node: `isRoot` says whether a block is marked as a root, and
 * `parentOf` names the block the first line into one comes from, or undefined for none. Never
 * while the page does not draw map nodes.
 */
export function isMapNode(
  id: string,
  isRoot: (block: string) => boolean,
  parentOf: (block: string) => string | undefined,
): boolean {
  if (!mapNodesDrawn) return false;
  const seen = new Set<string>();
  let at: string | undefined = id;
  while (at !== undefined && !seen.has(at) && seen.size < MAP_DEPTH) {
    seen.add(at);
    if (isRoot(at)) return true;
    at = parentOf(at);
  }
  return false;
}

/**
 * Whether the page draws mind map nodes as map nodes now.
 */
export function mapNodesAreDrawn(): boolean {
  return mapNodesDrawn;
}
