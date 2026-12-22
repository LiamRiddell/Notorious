/**
 * @module
 * Making a mind map from the rail (#1902, ADR-0423): the Shapes flyout's six layout tiles in
 * the reference whiteboard's order under Mind map, each placing a root pill 160 by 56 edged 2 units
 * in the first branch color and marked with its layout, and every name from outside that is no
 * layout (a prototype word, a look-alike, a layout of a newer build) placing an ordinary shape.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import { BLOCK_STYLE, MAP_LAYOUTS } from "@notorious/protocol";
import {
  MAP_ROOT_SIZE,
  mapLayoutOf,
  mapRootStyle,
  MIND_MAP_CHOICES,
  shapeSizeFor,
} from "../src/mindMapRootTool.ts";
import { NEW_SHAPE_LOOK, shapeStyleFor } from "../src/shapeToolChoices.ts";
import { SHAPE_VIEW } from "../src/shapeView.ts";

Deno.test("mind map tool: six tiles in the reference whiteboard's order under Mind map, each named", () => {
  assertEquals(MIND_MAP_CHOICES.map((choice) => choice.label), [
    "Right tree",
    "Top down tree",
    "Right elbows",
    "Top down elbows",
    "Two sided",
    "Two sided colorful",
  ]);
  assert(MIND_MAP_CHOICES.every((choice) => choice.tile === true));
  // The reference whiteboard's Shapes flyout has no mind map: the tiles are in the library, under
  // Mind map.
  assert(MIND_MAP_CHOICES.every((choice) => choice.flyout === false));
  assert(MIND_MAP_CHOICES.every((choice) => choice.category === "Mind map"));
  assertEquals(new Set(MIND_MAP_CHOICES.map((choice) => choice.icon)).size, 6);
});

Deno.test("mind map tool: each tile places a marked root pill in its layout", () => {
  for (const [index, choice] of MIND_MAP_CHOICES.entries()) {
    const layout = MAP_LAYOUTS[index];
    assert(layout !== undefined);
    assertEquals(mapLayoutOf(choice.id), layout);
    const style = shapeStyleFor(choice.id);
    assertEquals(style, mapRootStyle(layout));
    assertEquals([style.mapRoot, style.mapLayout, style.borderWidth], [true, layout, 2]);
    assertEquals(style.cornerRadius, MAP_ROOT_SIZE.h / 2, "a full radius");
    assert(check(BLOCK_STYLE, style).ok, "a style the board takes");
    assertEquals(shapeSizeFor(choice.id), { w: 160, h: 56 });
  }
  assertEquals(SHAPE_VIEW.tool?.addSize?.("mind_map_two_sided"), { w: 160, h: 56 });
});

Deno.test("mind map tool: a name that is no layout places an ordinary shape", () => {
  const names = [
    undefined,
    "",
    "mind_map_",
    "mind_map_RIGHT_TREE",
    "mind_map_right_tree\u200b",
    "mind_map_radial",
    "mind_map_\u0440ight_tree",
    "right_tree",
    ...PROTOTYPE_WORDS.map((word) => `mind_map_${word}`),
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    assertEquals(mapLayoutOf(name), undefined, String(name));
    assertEquals(shapeSizeFor(name), undefined, String(name));
    assertEquals(shapeStyleFor(name).mapRoot, undefined, String(name));
  }
  assertEquals(shapeStyleFor("mind_map_constructor"), NEW_SHAPE_LOOK);
});
