/**
 * @module
 * Each layout engine by its name (ADR-0130 and its addendum): what `board.block.layout` runs for
 * the engine it is given. The collaboration server plans the command, so the page never works a
 * layout out, and `tools/bundlePage.ts` swaps this file for `pageLayoutRun.ts` in the page, which
 * keeps the engines out of its first script.
 *
 * Adding an engine is one line in `LAYOUT_RUNS`, beside its name in `layoutEngines.ts`. Only the
 * grid reads a count of columns; every other engine is handed it and reads none.
 *
 * ```mermaid
 * flowchart LR
 *   PLAN["planLayout"] --> RUN["layOutBy: the engine by name"]
 *   RUN --> LAYERS["layOutFlow"]
 *   RUN --> FORCE["spreadByForce"]
 *   RUN --> TREE["layOutTree"]
 *   RUN --> MAP["layOutMindMap"]
 *   RUN --> RADIAL["layOutRadial"]
 *   RUN --> CIRCLE["layOutCircle"]
 *   RUN --> GRID["layOutGrid"]
 *   RUN --> PACK["layOutPack"]
 * ```
 */
import {
  type LayoutDirection,
  layOutFlow,
  type LayoutNode,
  type LayoutPlace,
} from "./flowLayout.ts";
import { spreadByForce } from "./forceLayout.ts";
import { layOutGrid } from "./gridLayout.ts";
import { LAYOUT_ENGINE_DIRECTION, type LayoutEngine } from "./layoutEngines.ts";
import { layOutPack } from "./packLayout.ts";
import { layOutCircle, layOutRadial } from "./radialLayout.ts";
import { layOutMindMap, layOutTree, type TreeOptions } from "./treeLayout.ts";

/**
 * One engine: blocks, their connectors, the way it runs and a grid's columns, to where each block
 * goes.
 */
type LayoutRun = (
  nodes: readonly LayoutNode[],
  edges: Iterable<{ readonly from: string; readonly to: string }>,
  direction: LayoutDirection,
  columns: number | undefined,
  gaps: TreeOptions | undefined,
) => LayoutPlace[];

/**
 * The engines by name. An engine that runs no way is handed its default direction and reads none.
 */
const LAYOUT_RUNS: Readonly<Record<LayoutEngine, LayoutRun>> = Object.freeze({
  layers: layOutFlow,
  force: (nodes, edges) => spreadByForce(nodes, edges),
  tree: (nodes, edges, direction, _columns, gaps) => layOutTree(nodes, edges, direction, gaps),
  mindMap: (nodes, edges, _direction, _columns, gaps) => layOutMindMap(nodes, edges, gaps),
  radial: (nodes, edges) => layOutRadial(nodes, edges),
  circle: (nodes, edges) => layOutCircle(nodes, edges),
  grid: (nodes, _edges, _direction, columns) => layOutGrid(nodes, columns),
  pack: (nodes) => layOutPack(nodes),
});

/**
 * Where each block goes when `engine` lays `nodes` out by `edges`, running `direction`, or the
 * engine's own way when none is given (right for a flow, down for a tree), a grid in `columns`
 * columns or nearest a square. The caller refuses a direction for an engine that runs none and
 * columns for any but the grid. Only the tree and the mind map read `gaps`, the layered layout's
 * when left out.
 */
export function layOutBy(
  engine: LayoutEngine,
  nodes: readonly LayoutNode[],
  edges: Iterable<{ readonly from: string; readonly to: string }>,
  direction?: LayoutDirection,
  columns?: number,
  gaps?: TreeOptions,
): LayoutPlace[] {
  const runs = direction ?? LAYOUT_ENGINE_DIRECTION[engine] ?? "right";
  return LAYOUT_RUNS[engine](nodes, edges, runs, columns, gaps);
}
