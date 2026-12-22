/**
 * @module
 * The shape tool (#63, #131), as the shapes plugin's view hands it to the rail: the Shapes
 * flyout's choices in the reference whiteboard's layout, Rectangle and Oval with R and O, every
 * other outline in the library alone under its category, More shapes opening it, S picking the
 * tool, the outline chosen given to the blocks the tool adds, and names from outside that are no
 * outline. The rail's slot, keys and an added block through the composed page are
 * `apps/desktop/plugins/tests/shapeRail.test.ts`.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InputError, TOOL_INPUT } from "@notorious/commands";
import { SHAPE_TYPES } from "@notorious/model/blocks";
import {
  NEW_SHAPE_LOOK,
  SHAPE_CATEGORIES,
  SHAPE_CHOICES,
  shapeStyleFor,
} from "../src/shapeToolChoices.ts";
import { SHAPE, SHAPE_SIZE } from "../src/shapeDefinition.ts";
import { SHAPE_VIEW } from "../src/shapeView.ts";
import { MIND_MAP_CHOICES } from "../src/mindMapRootTool.ts";

Deno.test("shape tool: the flyout lists Block arrow, then four shapes in the reference whiteboard's order, then More shapes (parity/rail/shapes.md)", () => {
  assertEquals(SHAPE_CHOICES.map((choice) => choice.id).sort(), [...SHAPE_TYPES].sort());
  assertEquals(SHAPE_CHOICES.slice(0, 5).map((choice) => choice.id), [
    "right_arrow",
    "rectangle",
    "circle",
    "rhombus",
    "triangle",
  ]);
  // Block arrow opens the lines' group, the four shapes are one group (no headings).
  assertEquals(SHAPE_CHOICES.slice(0, 5).map((choice) => choice.cluster), [
    "lines",
    "shapes",
    "shapes",
    "shapes",
    "shapes",
  ]);
  // R and O keep their keys; the five are in the flyout and no other outline is.
  const keys = Object.fromEntries(
    SHAPE_CHOICES.slice(0, 5).map((choice) => [choice.id, choice.key ?? ""]),
  );
  assertEquals([keys["rectangle"], keys["circle"]], ["R", "O"]);
  assert(SHAPE_CHOICES.slice(0, 5).every((choice) => choice.flyout !== false));
  // Every other outline is in the library alone, under a category.
  assertEquals(
    SHAPE_CHOICES.filter((choice) => choice.flyout === false).length,
    SHAPE_TYPES.length - 5,
  );
  assert(
    SHAPE_CHOICES.every((choice) =>
      SHAPE_CATEGORIES.some((category) => category === choice.category)
    ),
  );
  const tool = SHAPE_VIEW.tool;
  assert(tool !== null);
  assertEquals([tool.key, tool.railPlace, tool.icon, tool.label], [
    "S",
    4,
    "square",
    "Shapes and lines",
  ]);
  assertEquals(tool.holdsLines, true, "Shapes and lines holds the line's presets (fiveStars 02)");
  assertEquals(tool.library, "More shapes");
  assertEquals(tool.kitFlyout, undefined, "the app draws the flyout beside the slot");
  // The shapes, then the Mind map section's six layout tiles (#1902).
  assertEquals(tool.variants, [...SHAPE_CHOICES, ...MIND_MAP_CHOICES]);
  assert(tool.addStyle === shapeStyleFor);
});

Deno.test("shape tool: the outline chosen is the style the tool adds, with no fill (ADR-0432)", () => {
  assertEquals(shapeStyleFor("rhombus"), { fill: "none", shape: "rhombus" });
  assertEquals(shapeStyleFor("cloud"), { fill: "none", shape: "cloud" });
  // A rectangle is a shape's own outline, so it adds the look alone; no choice adds it too.
  assertEquals(shapeStyleFor("rectangle"), NEW_SHAPE_LOOK);
  assertEquals(shapeStyleFor(undefined), NEW_SHAPE_LOOK);
  assertEquals(NEW_SHAPE_LOOK, { fill: "none" });
});

Deno.test("shape tool: a new shape is the reference whiteboard's default, 120 square, no fill, the strong 2 unit border", () => {
  assertEquals(SHAPE.defaultSize, { w: 120, h: 120 });
  assertEquals(SHAPE_SIZE, { w: 120, h: 120 });
  // The border is the declaration's: auto, drawn in the kit's strongest ink, 2 wide and solid.
  assertEquals(SHAPE.style.border?.default, "auto");
  assertEquals(SHAPE.style.borderWidth?.default, 2);
  assertEquals(SHAPE.style.borderStyle?.default, "solid");
  // Shapes already on a board keep their fill: only the style a new shape starts with has none.
  assertEquals(SHAPE.style.fill?.default, "white");
});

Deno.test("hostile: a choice that is no outline adds a rectangle, and the command refuses it", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Circle", "сircle", "squircle"]) {
      assertEquals(shapeStyleFor(name), NEW_SHAPE_LOOK, JSON.stringify(name));
    }
  });
  assertEquals(shapeStyleFor("circle"), { fill: "none", shape: "circle" });
  for (const variant of ["Circle", "<script>", "a".repeat(65), "", "__proto__ x"]) {
    assertThrows(
      () => TOOL_INPUT.read({ tool: "shape", variant }, "input"),
      InputError,
      "variant",
      variant.slice(0, 20),
    );
  }
  assertEquals(TOOL_INPUT.read({ tool: "shape", variant: "right_arrow" }, "input"), {
    tool: "shape",
    variant: "right_arrow",
  });
});
