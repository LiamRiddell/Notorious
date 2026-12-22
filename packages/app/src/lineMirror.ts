/**
 * @module
 * What the board's mirror says of the lines at a block (#1830, connector.md section 12): "Shape,
 * Review, connected to: Ship (arrow), Fix (arrow)", each name that of the block at the line's other
 * end, followed by "(arrow)" when the line ends in an arrowhead there. Read from the lines among the
 * blocks, one index built when the mirror is; a line with a free end or a loop on one block says
 * nothing, and at most `MOST_CONNECTIONS` are named, the rest counted.
 */

/**
 * One line at a block, as the mirror names it: the block at its other end and whether an arrowhead
 * stands there.
 */
export interface Connection {
  readonly name: string;
  readonly arrow: boolean;
}

/**
 * Where the mirror finds the lines at a block: none for a block with none.
 */
export type ConnectionsOf = (id: string) => readonly Connection[];

/**
 * No block has a line.
 */
export const NO_CONNECTIONS: ConnectionsOf = (): readonly Connection[] => [];

/**
 * The most lines the mirror names for one block; the rest are counted.
 */
export const MOST_CONNECTIONS = 5;

/**
 * A line as the mirror reads it: its ends and the caps at its start and end, left out for a line of
 * the default look (an arrowhead at its end only).
 */
export interface MirrorLine {
  readonly from: unknown;
  readonly to: unknown;
  readonly style?: { readonly startCap?: unknown; readonly endCap?: unknown } | undefined;
}

/**
 * Whether `cap` is an arrowhead or another mark: anything but none.
 */
function marked(cap: unknown, fallback: boolean): boolean {
  return cap === undefined ? fallback : cap !== "none";
}

/**
 * The lines at every block from `lines`, each end named by `nameOf`, built once.
 */
export function connectionsFrom(
  lines: Iterable<MirrorLine>,
  nameOf: (id: string) => string | undefined,
): ConnectionsOf {
  const at = new Map<string, Connection[]>();
  const add = (id: string, other: string, arrow: boolean) => {
    const name = nameOf(other);
    if (name === undefined || nameOf(id) === undefined) return;
    at.set(id, [...at.get(id) ?? [], { name, arrow }]);
  };
  for (const line of lines) {
    if (typeof line.from !== "string" || typeof line.to !== "string" || line.from === line.to) {
      continue;
    }
    // At the start block an arrow stands at the end; at the end block, at the start.
    add(line.from, line.to, marked(line.style?.endCap, true));
    add(line.to, line.from, marked(line.style?.startCap, false));
  }
  return (id) => at.get(id) ?? [];
}
