/**
 * @module
 * The page's stand-in for `layoutRun.ts`. A layout is worked out where `board.block.layout` is
 * planned, in the collaboration server, so the page never runs an engine. `tools/bundlePage.ts`
 * maps `layoutRun.ts` to this file when it bundles the page, which keeps the layered, force, tree,
 * mind map, radial, circle, grid and pack engines out of the first script. A page that asked for
 * a layout would fail here, by name, and not move blocks somewhere that looked right.
 */
import { NotSupportedError } from "@notorious/validation/errors";
import type { LayoutDirection, LayoutNode, LayoutPlace } from "./flowLayout.ts";
import type { LayoutEngine } from "./layoutEngines.ts";
import type { TreeOptions } from "./treeLayout.ts";

/**
 * Refuses: the page does not work layouts out.
 */
export function layOutBy(
  _engine: LayoutEngine,
  _nodes: readonly LayoutNode[],
  _edges: Iterable<{ readonly from: string; readonly to: string }>,
  _direction?: LayoutDirection,
  _columns?: number,
  _gaps?: TreeOptions,
): LayoutPlace[] {
  throw new NotSupportedError({
    message: "Layouts are worked out by the collaboration server, not the page",
    part: "page",
  });
}
