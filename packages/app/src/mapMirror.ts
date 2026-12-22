/**
 * @module
 * What the board's mirror says of a mind map node (#1833, mind-map.md section 12): the root as
 * "Mind map, Topic, 3 branches" and every other node as "Branch, Design, level 1, 2 children". The
 * level and the children are read from the lines among the blocks, one index built when the mirror
 * is, and a node counts as one of a map only when climbing the lines into it reaches a root (a shape
 * marked `mapRoot`); a loop of lines or a climb of more than `MOST_LEVELS` steps is no map.
 */

/**
 * What the mirror says of one node of a map.
 */
export interface MapFacts {
  /**
   * How many lines up the root is: 0 for the root itself.
   */
  readonly level: number;
  /**
   * How many nodes its lines go to.
   */
  readonly children: number;
  /**
   * Whether it is the root.
   */
  readonly root: boolean;
}

/**
 * Where the mirror finds a node's map facts: none for a block that is in no map.
 */
export type MapFactsOf = (id: string) => MapFacts | undefined;

/**
 * No block is in a map.
 */
export const NO_MAP_FACTS: MapFactsOf = (): MapFacts | undefined => undefined;

/**
 * The most lines climbed to find a root: past it, or round a loop, a block is in no map.
 */
export const MOST_LEVELS = 64;

/**
 * The map facts of every block, from `blockOf` and the `lines` among them, built once.
 */
export function mapFactsFrom(
  blockOf: (id: string) => { readonly style: { readonly mapRoot?: unknown } } | undefined,
  lines: Iterable<{ readonly from: unknown; readonly to: unknown }>,
): MapFactsOf {
  // Each node's parent line and each node's children, from the lines.
  const into = new Map<string, string>();
  const out = new Map<string, Set<string>>();
  for (const line of lines) {
    if (typeof line.from !== "string" || typeof line.to !== "string" || line.from === line.to) {
      continue;
    }
    if (!into.has(line.to)) into.set(line.to, line.from);
    const children = out.get(line.from) ?? new Set<string>();
    children.add(line.to);
    out.set(line.from, children);
  }
  const isRoot = (id: string) => blockOf(id)?.style.mapRoot === true;
  // Up the lines to the root, counting levels; a loop or a long climb reaches none.
  return (id) => {
    let at = id;
    for (let level = 0; level <= MOST_LEVELS; level++) {
      if (isRoot(at)) {
        return { level, children: out.get(id)?.size ?? 0, root: level === 0 };
      }
      const parent = into.get(at);
      if (parent === undefined) return undefined;
      at = parent;
    }
    return undefined;
  };
}
