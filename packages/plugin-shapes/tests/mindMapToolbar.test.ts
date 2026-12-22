/**
 * @module
 * A mind map root's bar (#1903): Layout and Branch color show over a root selected alone and over
 * nothing else, each choice names its command with the root's id, the state is the root's layout
 * and color, and a hostile selection (several blocks, a shape with no mark, a locked root) runs
 * nothing it should not.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/app/plugin";
import { MAP_LAYOUTS } from "@notorious/protocol";
import {
  colorState,
  layoutState,
  MAP_COLOR_CHOICES,
  MAP_COLOR_MENU,
  MAP_LAYOUT_CHOICES,
  MAP_SECTION,
  selectedRoot,
} from "../src/mindMapToolbar.ts";
import { SHAPE_TOOLBAR } from "../src/shapeToolbar.ts";

/**
 * A shape block, marked as a root when `style` says so.
 */
function shape(id: string, style: SceneBlock["style"] = {}): SceneBlock {
  return {
    id,
    kind: "shape",
    x: 0,
    y: 0,
    w: 160,
    h: 56,
    title: "",
    text: "Topic",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style,
  };
}

const ROOT = shape("m", { mapRoot: true, mapLayout: "two_sided", border: "blue" });

Deno.test("mind map bar: its section shows over a root selected alone, and over nothing else", () => {
  assert(SHAPE_TOOLBAR.includes(MAP_SECTION));
  assertEquals(MAP_SECTION.shows?.({ blocks: [ROOT] }), true);
  assertEquals(MAP_SECTION.shows?.({ blocks: [] }), false);
  assertEquals(MAP_SECTION.shows?.({ blocks: [shape("s")] }), false);
  assertEquals(MAP_SECTION.shows?.({ blocks: [ROOT, shape("s")] }), false);
  assertEquals(MAP_SECTION.shows?.({ blocks: [ROOT, shape("n", { mapRoot: true })] }), false);
  assertEquals(selectedRoot({ blocks: [shape("s", { mapRoot: false })] }), undefined);
});

Deno.test("mind map bar: Layout lists the six layouts and runs the map's layout command for the root", () => {
  assertEquals(MAP_LAYOUT_CHOICES.map((choice) => choice.id), [...MAP_LAYOUTS]);
  assertEquals(
    MAP_LAYOUT_CHOICES.map((choice) => choice.label),
    [
      "Right tree",
      "Top down tree",
      "Right elbows",
      "Top down elbows",
      "Two sided",
      "Two sided colorful",
    ],
  );
  for (const choice of MAP_LAYOUT_CHOICES) {
    assertEquals(choice.command, "board.mindmap.layout");
    assertEquals(choice.inputs({ blocks: [ROOT] }), [{ id: "m", layout: choice.id }]);
    assertEquals(choice.inputs({ blocks: [] }), []);
    assertEquals(choice.inputs({ blocks: [ROOT, shape("s")] }), []);
    assertEquals(choice.inputs({ blocks: [shape("s")] }), []);
  }
  assertEquals(layoutState({ blocks: [ROOT] }), "two_sided");
  assertEquals(layoutState({ blocks: [shape("m", { mapRoot: true })] }), "right_tree");
  assertEquals(layoutState({ blocks: [shape("s")] }), undefined);
});

Deno.test("mind map bar: Branch color lists the eight hues and runs the map's color command for the root", () => {
  assertEquals(MAP_COLOR_CHOICES.length, 8);
  assert(!MAP_COLOR_CHOICES.some((color) => color.includes("gray")), "gray is left out");
  assertEquals(MAP_COLOR_MENU.map((choice) => choice.swatch), [...MAP_COLOR_CHOICES]);
  for (const choice of MAP_COLOR_MENU) {
    assertEquals(choice.command, "board.mindmap.color");
    assertEquals(choice.inputs({ blocks: [ROOT] }), [{ id: "m", color: choice.id }]);
    assertEquals(choice.inputs({ blocks: [ROOT, shape("s")] }), []);
  }
  assertEquals(colorState({ blocks: [ROOT] }), "blue");
  // A custom color or none is no one of the eight, so none is marked.
  assertEquals(
    colorState({ blocks: [shape("m", { mapRoot: true, border: "#336699" })] }),
    undefined,
  );
  assertEquals(colorState({ blocks: [shape("s", { border: "blue" })] }), undefined);
});
