/**
 * @module
 * What frames hiding their contents keep off the screen (#128, ADR-0090): every block inside one
 * at any depth, nested hidden frames included, and the connectors touching only such blocks. The
 * scene works the set out again when a frame is hidden or shown or a block changes frame, and
 * leaves those blocks out of its spatial index, its layers and the minimap. A fold (ADR-0139)
 * conceals the same way, and takes every connector with an end on a block it puts away.
 */
import type { SceneConnector } from "./sceneConnector.ts";

/**
 * The blocks inside frames `hidden` at any depth, read through `childrenOf`; a loop in the
 * frames is walked once, and a hidden frame is never inside itself.
 */
export function concealedBy(
  hidden: Iterable<string>,
  childrenOf: (id: string) => Iterable<string> | undefined,
): Set<string> {
  const found = new Set<string>();
  for (const frame of hidden) {
    const queue = [...childrenOf(frame) ?? []];
    for (let at = 0; at < queue.length; at++) {
      const id = queue[at] ?? "";
      if (found.has(id) || id === frame) continue;
      found.add(id);
      queue.push(...childrenOf(id) ?? []);
    }
  }
  return found;
}

/**
 * The blocks `ids` and everything inside them at any depth, in the order found: `ids` first, then
 * each level breadth first. A loop in the frames is walked once, and an id that names no block
 * stays in the answer (a gesture may name a block a peer just removed).
 */
export function withContents(
  ids: readonly string[],
  childrenOf: (id: string) => Iterable<string> | undefined,
): string[] {
  const out = new Set(ids);
  for (const id of concealedBy(ids, childrenOf)) out.add(id);
  return [...out];
}

/**
 * Whether a connector touches only hidden blocks: every end on a block is hidden, and at least
 * one end is on a block (a line between two free points belongs to no frame).
 */
export function touchesOnlyHidden(
  connector: Pick<SceneConnector, "from" | "to">,
  concealed: ReadonlySet<string>,
): boolean {
  const blocks = [connector.from, connector.to].filter((end) => typeof end === "string");
  return blocks.length > 0 && blocks.every((end) => concealed.has(end));
}

/**
 * Whether a connector has an end on a block a fold puts away (#550, ADR-0139): it goes with that
 * block, as React Flow's expand and collapse example hides the edges of a hidden node, even when
 * its other end is on the folded block itself.
 */
export function touchesFolded(
  connector: Pick<SceneConnector, "from" | "to">,
  foldedAway: ReadonlySet<string>,
): boolean {
  const { from, to } = connector;
  return (typeof from === "string" && foldedAway.has(from)) ||
    (typeof to === "string" && foldedAway.has(to));
}
