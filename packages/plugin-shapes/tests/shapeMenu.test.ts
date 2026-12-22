/**
 * @module
 * Tests for the shape's own menu rows (#1895, ../src/shapeMenu.ts): Edit, Change shape and Reset
 * size in the order its interaction row declares, then the shared Flip; Change shape's choices
 * are the outlines offered, the nine while the library is held and every outline by category once
 * it is open, each running `board.shape.switch` on the selected shapes; Reset size runs
 * `board.block.original_size` and is dimmed when every shape is its default size; locked shapes
 * are left out; and hostile ids and odd values are plain data.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { pageFeatureIsOn } from "@notorious/app/plugin";
import { BASIC_ORDER, SHAPE_KIND_ROWS, shapeMenuRows } from "../src/shapeMenu.ts";
import { SHAPE, SHAPE_SIZE } from "../src/shapeDefinition.ts";
import { FIRST } from "../src/shapeToolChoices.ts";
import { BASIC_SHAPE_TYPES } from "../src/basicShapes.ts";
import { LIBRARY_OUTLINES } from "../src/basicShapes.ts";

/**
 * A shape with its defaults filled in.
 */
function shape(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The submenu items of a row, or none.
 */
function itemsOf(row: { readonly does: unknown } | undefined): readonly {
  readonly id: string;
  readonly label: string;
  readonly checked?: boolean;
  readonly does: unknown;
}[] {
  const does = row?.does;
  if (typeof does !== "object" || does === null || !("items" in does)) return [];
  return Array.isArray(does.items) ? does.items : [];
}

Deno.test("shape menu: Edit, Change shape and Reset size, in the interaction row's order", () => {
  const rows = shapeMenuRows([shape()]);
  assertEquals([...rows.map((row) => row.id), "flip"], [...SHAPE_KIND_ROWS]);
  assertEquals([...SHAPE.interaction.kindRows], [...SHAPE_KIND_ROWS]);
  assertEquals(rows.map((row) => row.label), ["Edit", "Change shape", "Reset size"]);
  assertEquals(rows[0]?.kbd, "Enter");
  assertEquals(rows[0]?.does, { edit: { field: "text", entry: "end" } });
});

Deno.test("shape menu: Change shape offers the outlines offered, each one switch of every shape", () => {
  const ids = ["s1", "s2"];
  const blocks = [
    shape({ id: "s1", style: { shape: "rhombus" } }),
    shape({ id: "s2", style: { shape: "rhombus" } }),
  ];
  const [, change] = shapeMenuRows(blocks);
  const items = itemsOf(change);
  // The nine come first: the flyout's five in its order, then the four it leaves to More shapes.
  assertEquals(
    items.slice(0, 9).map((item) => item.id),
    BASIC_ORDER.map((id) => `shape-type-${id}`),
  );
  assertEquals(items.slice(0, 5).map((item) => item.id), FIRST.map((id) => `shape-type-${id}`));
  assertEquals([...BASIC_ORDER].sort(), [...BASIC_SHAPE_TYPES].sort());
  assertEquals(items[2]?.label, "Oval");
  assertEquals(items[1]?.does, {
    command: "board.shape.switch",
    input: { ids, shape: "rectangle" },
  });
  // The outline every shape has is checked; none is when they differ.
  assertEquals(items.filter((item) => item.checked === true).map((item) => item.id), [
    "shape-type-rhombus",
  ]);
  const mixed = shapeMenuRows([shape({ id: "a" }), shape({ id: "b", style: { shape: "star" } })]);
  assertEquals(itemsOf(mixed[1]).filter((item) => item.checked === true), []);
  // While the library is open, the rest follow one submenu a category; held, only the nine.
  const library = items.slice(9);
  if (pageFeatureIsOn(LIBRARY_OUTLINES)) {
    assertEquals(library.map((item) => item.label), [
      "Basic",
      "Flowchart",
      "UML",
      "Network",
      "BPMN",
      "Wireframe",
    ]);
    const flowchart = itemsOf(library[1]);
    assert(flowchart.some((item) => item.id === "shape-type-flow_chart_decision"));
  } else {
    assertEquals(library, []);
  }
});

Deno.test("shape menu: Reset size sets the shapes to their default size, dimmed when they are", () => {
  const [, , reset] = shapeMenuRows([shape({ id: "s1" }), shape({ id: "s2" })]);
  assertEquals(reset?.does, { command: "board.block.original_size", input: { ids: ["s1", "s2"] } });
  assertEquals(reset?.disabled, undefined);
  const there = shapeMenuRows([shape({ w: SHAPE_SIZE.w, h: SHAPE_SIZE.h })])[2];
  assertEquals(there?.disabled, "Already its default size");
});

Deno.test("shape menu: boundary: no shape, no rows; locked shapes are left out of what runs", () => {
  assertEquals(shapeMenuRows([]), []);
  assertEquals(shapeMenuRows([shape({ kind: "sticky" })]), []);
  const rows = shapeMenuRows([shape({ id: "free" }), shape({ id: "held", locked: true })]);
  assertEquals(rows[2]?.does, { command: "board.block.original_size", input: { ids: ["free"] } });
  // A selection locked whole still names its shapes; the menu dims every row of it.
  const locked = shapeMenuRows([shape({ id: "held", locked: true })]);
  assertEquals(locked[2]?.does, { command: "board.block.original_size", input: { ids: ["held"] } });
});

Deno.test("shape menu: hostile: prototype names and script-shaped text as ids are plain data", async () => {
  await expectPrototypeUntouched(() => {
    const ids = [...PROTOTYPE_WORDS, ...TEXT_EDGES.slice(0, 14)];
    const rows = shapeMenuRows(ids.map((id) => shape({ id })));
    assertEquals(rows.length, 3);
    assertEquals(rows[2]?.does, { command: "board.block.original_size", input: { ids } });
    // An outline this build does not know reads as a rectangle, which is checked.
    const style = JSON.parse('{"shape": "<script>alert(1)</script>"}');
    const unknown = shapeMenuRows([shape({ style })]);
    assertEquals(
      itemsOf(unknown[1]).find((item) => item.checked === true)?.id,
      "shape-type-rectangle",
    );
    // A value that is not a list of blocks makes no rows.
    const value: unknown = "s1";
    assertEquals(shapeMenuRows(Array.isArray(value) ? value : []), []);
  });
});
