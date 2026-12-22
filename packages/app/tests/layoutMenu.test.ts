/**
 * @module
 * The Layout menu (#1264): every engine `board.block.layout` takes is listed with its glyph, an
 * engine that runs a way as a submenu of the four directions and one that runs none as one row;
 * every row's input is one the command reads, naming every selected block; the toolbar's Align
 * section holds Layout beside Align; the right-click menu's Layout holds the same rows, after
 * Arrange, for two or more blocks, dimmed when a block is locked in place; and choices naming a
 * submenu are gathered into it where the first stood, ids that look like inherited properties or
 * like each other kept apart.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { LAYOUT_ENGINES, NO_STYLE } from "@notorious/model/blocks";
import { choiceRows } from "../src/blocks/selectionToolbar.ts";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { LAYOUT_CHOICES } from "../src/blocks/shared/layoutMenu.ts";
import { ALIGN_SECTION } from "../src/blocks/shared/sections.ts";
import type { ControlChoice, MenuRow, SelectionView } from "../src/blocks/shared/contract.ts";

/**
 * A sticky with its defaults filled in.
 */
function block(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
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
 * The rows a submenu row holds, or none.
 */
function itemsOf(row: MenuRow | undefined): readonly MenuRow[] {
  return row !== undefined && "items" in row.does ? row.does.items : [];
}

/**
 * The Layout rows for `blocks`, as the toolbar's menu shows them.
 */
function layoutRows(blocks: readonly SceneBlock[]): readonly MenuRow[] {
  return choiceRows(LAYOUT_CHOICES, { blocks }, undefined);
}

Deno.test("layout menu: each engine with its glyph, the ones that run a way with four directions", () => {
  const rows = layoutRows([block("a"), block("b")]);
  assertEquals(rows.map((row) => [row.id, row.label, row.icon]), [
    ["layout.layers", "Flow", "workflow"],
    ["layout.tree", "Tree", "network"],
    ["layout.mindMap", "Mind map", "list-tree"],
    ["layout.radial", "Radial", "circle-dot"],
    ["layout.circle", "Circle", "circle"],
    ["layout.force", "Spread out by connectors", "share-2"],
    ["layout.grid", "Grid", "layout-grid"],
    ["layout.pack", "Pack tightly", "layout-dashboard"],
  ]);
  for (const id of ["layout.layers", "layout.tree"]) {
    const directions = itemsOf(rows.find((row) => row.id === id));
    assertEquals(directions.map((row) => [row.label, row.icon]), [
      ["Left to right", "arrow-right"],
      ["Top to bottom", "arrow-down"],
      ["Right to left", "arrow-left"],
      ["Bottom to top", "arrow-up"],
    ], id);
  }
  // An engine that runs no way is one row that runs the command.
  assertEquals(rows[2]?.does, {
    command: "board.block.layout",
    each: [{ ids: ["a", "b"], engine: "mindMap" }],
  });
  // A radial tree and a circle go all the way around, so they run no way either (#1265).
  for (const [at, engine] of [[3, "radial"], [4, "circle"]] as const) {
    assertEquals(rows[at]?.does, {
      command: "board.block.layout",
      each: [{ ids: ["a", "b"], engine }],
    }, engine);
    assertEquals(itemsOf(rows[at]), [], engine);
  }
  // A grid and a packing run no way either: one row each, reading no columns from the menu.
  assertEquals(rows.slice(6).map((row) => row.does), [
    { command: "board.block.layout", each: [{ ids: ["a", "b"], engine: "grid" }] },
    { command: "board.block.layout", each: [{ ids: ["a", "b"], engine: "pack" }] },
  ]);
});

Deno.test("layout menu: every engine the command takes is listed, for the whole selection", () => {
  // The arranging plugin's board.block.layout reads each input (arrangingCommands.test.ts).
  const engines = new Set<unknown>();
  const selection: SelectionView = { blocks: [block("a"), block("b"), block("c")] };
  for (const choice of LAYOUT_CHOICES) {
    assertEquals(choice.command, "board.block.layout", choice.id);
    for (const input of choice.inputs(selection)) {
      assertEquals(Reflect.get(Object(input), "ids"), ["a", "b", "c"], choice.id);
      engines.add(Reflect.get(Object(input), "engine"));
    }
  }
  assertEquals([...engines].sort(), [...LAYOUT_ENGINES].sort());
});

Deno.test("layout menu: the toolbar's Align section holds Layout beside Align", () => {
  assertEquals(ALIGN_SECTION.controls.map((control) => [control.id, control.label]), [
    ["align", "Align"],
    ["layout", "Layout"],
  ]);
  const layout = ALIGN_SECTION.controls[1];
  assert(layout !== undefined && "choices" in layout.action);
  assertEquals(layout.action.choices, LAYOUT_CHOICES);
  assertEquals(layout.action.shows, "icon");
  // The Align menu no longer lists the layouts.
  const align = ALIGN_SECTION.controls[0];
  assert(align !== undefined && "choices" in align.action);
  assertEquals(align.action.choices.filter((choice) => choice.id.startsWith("layout.")), [
    align.action.choices.find((choice) => choice.id === "layout.separate"),
  ]);
});

Deno.test("layout menu: the right-click menu holds Layout out, the toolbar keeps it (ADR-0417 N1)", () => {
  const options = { lockedBy: () => undefined, covers: false };
  const two = selectionMenu([], [block("a"), block("b")], options);
  assertEquals(two.sections.flat().some((entry) => entry.id === "layout"), false);
  const arrange = two.sections.find((rows) => rows.some((row) => row.id === "arrange"));
  assertEquals(arrange?.map((row) => row.id), ["arrange"]);
});

Deno.test("layout menu: choices naming a submenu are gathered where the first stood", () => {
  const choice = (id: string, submenu?: string): ControlChoice => ({
    id,
    label: id,
    command: "board.block.layout",
    inputs: () => [],
    ...(submenu === undefined ? {} : { submenu: { id: submenu, label: submenu } }),
  });
  const rows = choiceRows(
    [choice("one"), choice("x1", "x"), choice("two"), choice("y1", "y"), choice("x2", "x")],
    { blocks: [] },
    "x2",
  );
  assertEquals(rows.map((row) => row.id), ["one", "x", "two", "y"]);
  assertEquals(itemsOf(rows[1]).map((row) => [row.id, row.checked]), [
    ["x1", undefined],
    ["x2", true],
  ]);
});

Deno.test("layout menu: hostile: prototype and look-alike submenu ids stay apart", async () => {
  await expectPrototypeUntouched(() => {
    const choices = [...PROTOTYPE_WORDS, "x", "х"].map((word): ControlChoice => ({
      id: `choice-${word}`,
      label: word,
      command: "board.block.layout",
      inputs: () => [],
      submenu: { id: word, label: word },
    }));
    const rows = choiceRows(choices, { blocks: [] }, undefined);
    assertEquals(rows.length, PROTOTYPE_WORDS.length + 2);
    for (const row of rows) assertEquals(itemsOf(row).length, 1, row.id);
  });
});

Deno.test("layout menu: hostile: ids named like inherited properties reach the input as they are", () => {
  const blocks = PROTOTYPE_WORDS.map((word) => block(word));
  const [flow] = layoutRows(blocks);
  const [right] = itemsOf(flow);
  assertEquals(right?.does, {
    command: "board.block.layout",
    each: [{ ids: [...PROTOTYPE_WORDS], engine: "layers", direction: "right" }],
  });
});
