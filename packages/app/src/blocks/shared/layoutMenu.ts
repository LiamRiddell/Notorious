/**
 * @module
 * The Layout menu (#1264): every way `board.block.layout` lays blocks out, by their connectors or
 * as a grid or a packing by size alone (#1266), each with its glyph, and an engine that runs a way lists the four directions in a submenu of
 * its own. The context toolbar's Layout control and the selection's right-click menu both list
 * these choices, each one change and one undo step.
 *
 * Adding an engine to the menu is one line in `LAYOUT_MENU`, with its name in the
 * `bar.layoutEngine` message; whether it has directions comes from the model's
 * `LAYOUT_ENGINE_DIRECTION`.
 *
 * ```mermaid
 * flowchart LR
 *   MENU["LAYOUT_MENU: engine and glyph"] --> CHOICES["LAYOUT_CHOICES"]
 *   DIRECTIONS["LAYOUT_ENGINE_DIRECTION"] -->|"a submenu of directions, or one row"| CHOICES
 *   CHOICES --> BAR["the toolbar's Layout"]
 *   CHOICES --> RIGHT["the right-click menu's Layout"]
 * ```
 */
import {
  LAYOUT_DIRECTIONS,
  LAYOUT_ENGINE_DIRECTION,
  type LayoutDirection,
  type LayoutEngine,
} from "@notorious/model/blocks";
import type { ChoiceSubmenu, ControlChoice, SceneBlock, SelectionView } from "./contract.ts";
import { worded } from "./worded.ts";

/**
 * The engines the menu lists, in its order, each with its glyph.
 */
const LAYOUT_MENU: readonly (readonly [LayoutEngine, string])[] = Object.freeze(
  [
    ["layers", "workflow"],
    ["tree", "network"],
    ["mindMap", "list-tree"],
    ["radial", "circle-dot"],
    ["circle", "circle"],
    ["force", "share-2"],
    ["grid", "layout-grid"],
    ["pack", "layout-dashboard"],
  ] as const,
);

/**
 * Each direction's glyph: an arrow the way the layout runs.
 */
const DIRECTION_ICONS: Readonly<Record<LayoutDirection, string>> = Object.freeze({
  right: "arrow-right",
  down: "arrow-down",
  left: "arrow-left",
  up: "arrow-up",
});

/**
 * Each selection's block ids, made once for all the menu's choices: a menu over 10,000 blocks
 * lists twelve choices, and each would map the selection again.
 */
const IDS_BY_BLOCKS = new WeakMap<readonly SceneBlock[], readonly string[]>();

/**
 * The ids of the selection's blocks, in order.
 */
function idsOf(selection: SelectionView): readonly string[] {
  const known = IDS_BY_BLOCKS.get(selection.blocks);
  if (known !== undefined) return known;
  const ids = selection.blocks.map((block) => block.id);
  IDS_BY_BLOCKS.set(selection.blocks, ids);
  return ids;
}

/**
 * One engine's choices: a row for an engine that runs no way, or one row a direction in a
 * submenu named for the engine.
 */
function engineChoices([engine, icon]: readonly [LayoutEngine, string]): ControlChoice[] {
  const id = `layout.${engine}`;
  const inputs = (direction?: LayoutDirection) => (selection: SelectionView) => [{
    ids: idsOf(selection),
    engine,
    ...(direction === undefined ? {} : { direction }),
  }];
  const command = "board.block.layout";
  if (LAYOUT_ENGINE_DIRECTION[engine] === null) {
    return [worded<ControlChoice>("bar.layoutEngine", { id, icon, command, inputs: inputs() }, {
      engine,
    })];
  }
  const submenu = worded<ChoiceSubmenu>("bar.layoutEngine", { id, icon }, { engine });
  return LAYOUT_DIRECTIONS.map((direction) =>
    worded<ControlChoice>("bar.layoutDirection", {
      id: `${id}.${direction}`,
      icon: DIRECTION_ICONS[direction],
      command,
      inputs: inputs(direction),
      submenu,
    }, { direction })
  );
}

/**
 * The Layout menu's choices: each engine of `LAYOUT_MENU` in order, its directions gathered in
 * its submenu.
 */
export const LAYOUT_CHOICES: readonly ControlChoice[] = Object.freeze(
  LAYOUT_MENU.flatMap(engineChoices),
);
