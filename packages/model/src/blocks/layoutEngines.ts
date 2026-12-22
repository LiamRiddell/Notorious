/**
 * @module
 * The ways `board.block.layout` can lay blocks out, by their connectors or by size alone (ADR-0130
 * and its addenda, ADR-0131), by name, and the way each runs unless told: the names only, so the page's
 * menus and the command's input read them without carrying the engines themselves, which
 * `layoutRun.ts` holds.
 *
 * Adding an engine is its name here, its default direction in `LAYOUT_ENGINE_DIRECTION`, its line
 * in `layoutRun.ts` and its line in the app's Layout menu (`layoutMenu.ts`).
 *
 * ```mermaid
 * flowchart LR
 *   NAMES["LAYOUT_ENGINES: the names"] --> INPUT["board.block.layout's engine"]
 *   NAMES --> MENU["the Layout menu"]
 *   NAMES --> RUN["layoutRun.ts: the engines"]
 * ```
 */
import type { LayoutDirection } from "./flowLayout.ts";

/**
 * The ways blocks can be laid out by their connectors: in ranks along the flow (`layOutFlow`),
 * spread by forces (`spreadByForce`), as a tidy tree (`layOutTree`) or as a mind map, its root in
 * the middle (`layOutMindMap`), as a radial tree in rings around one block (`layOutRadial`) or
 * evenly on one circle (`layOutCircle`); and the ways that read no connectors: as a grid in
 * reading order (`layOutGrid`) or packed tightly, largest first (`layOutPack`).
 */
export const LAYOUT_ENGINES = Object.freeze(
  ["layers", "force", "tree", "mindMap", "radial", "circle", "grid", "pack"] as const,
);

/**
 * One of `LAYOUT_ENGINES`.
 */
export type LayoutEngine = (typeof LAYOUT_ENGINES)[number];

/**
 * The way each engine runs when no direction is given, or null for an engine that runs no way
 * and so refuses one: a flow runs right and a tree down, while a force layout, a mind map (whose
 * branches go both ways), a radial tree and a circle (which go all the way around) take none, nor
 * do a grid and a packing, which read no flow.
 */
export const LAYOUT_ENGINE_DIRECTION: Readonly<Record<LayoutEngine, LayoutDirection | null>> =
  Object.freeze({
    layers: "right",
    force: null,
    tree: "down",
    mindMap: null,
    radial: null,
    circle: null,
    grid: null,
    pack: null,
  });

/**
 * Whether an engine lays its blocks out along a flow whose connectors can take the sides facing
 * each other (#548): every engine but the force layout, which keeps the shape the person drew,
 * and the grid and the packing, which lay out no flow.
 */
export const LAYOUT_ENGINE_SIDES: Readonly<Record<LayoutEngine, boolean>> = Object.freeze({
  layers: true,
  force: false,
  tree: true,
  mindMap: true,
  radial: true,
  circle: true,
  grid: false,
  pack: false,
});
