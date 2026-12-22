/**
 * @module
 * Tests for the sticky's own menu rows (#1891, ../src/stickyMenu.ts): Edit, Color, Shape and Size
 * in the order its interaction row declares, each submenu choice running one registered command on
 * the selected stickies, nothing for no sticky, and hostile ids kept as plain data; and one
 * original size, the model's, read alike by the drawing and the definition.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { authorLabel, NO_STYLE, STICKY_COLORS, stickySize } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { joinModelParts } from "@notorious/model/plugin";
import { STICKIES_MODEL } from "../model.ts";
import { STICKY_KIND_ROWS, stickyMenuRows, stickyShapesOf } from "../src/stickyMenu.ts";
import { STICKY, stickyShapeOfBlock } from "../src/stickyDefinition.ts";
import { STICKY_DRAWING } from "../src/stickyDrawing.ts";
import { STICKY_AUTHOR_WORDS } from "../src/stickyWords.ts";

joinModelParts([STICKIES_MODEL]);

/**
 * The submenu items of a row, or none.
 */
function itemsOf(row: { readonly does: unknown } | undefined): readonly {
  readonly id: string;
  readonly does: unknown;
  readonly swatch?: string;
}[] {
  const does = row?.does;
  if (typeof does !== "object" || does === null || !("items" in does)) return [];
  return Array.isArray(does.items) ? does.items : [];
}

Deno.test("sticky menu: Edit, Color, Shape and Size, in the interaction row's order", () => {
  const rows = stickyMenuRows(["s1"], []);
  assertEquals(rows.map((row) => row.id), [...STICKY_KIND_ROWS]);
  assertEquals([...STICKY.interaction.kindRows], [...STICKY_KIND_ROWS]);
  assertEquals(rows.map((row) => row.label), ["Edit", "Color", "Shape", "Size"]);
  assertEquals(rows[0]?.kbd, "Enter");
  assertEquals(rows[0]?.does, { edit: { field: "text", entry: "end" } });
});

Deno.test("sticky menu: each choice runs one command on every selected sticky", () => {
  const ids = ["s1", "s2"];
  const [, color, shape, size] = stickyMenuRows(ids, []);
  const colors = itemsOf(color);
  assertEquals(colors.map((item) => item.swatch), [...STICKY_COLORS]);
  assertEquals(colors[1]?.does, {
    command: "board.block.style",
    input: { ids, patch: { fill: "light_yellow" } },
  });
  assertEquals(itemsOf(shape).map((item) => item.does), [
    { command: "board.sticky.shape", input: { ids, shape: "square" } },
    { command: "board.sticky.shape", input: { ids, shape: "rectangle" } },
  ]);
  assertEquals(itemsOf(size).map((item) => item.does), [
    { command: "board.sticky.size", input: { ids, size: "S" } },
    { command: "board.sticky.size", input: { ids, size: "M" } },
    { command: "board.sticky.size", input: { ids, size: "L" } },
  ]);
});

Deno.test("sticky menu: boundary: no sticky, no rows; the ids are copied, never shared", () => {
  assertEquals(stickyMenuRows([], []), []);
  const ids = ["s1"];
  const rows = stickyMenuRows(ids, []);
  ids.push("s2");
  const input = Reflect.get(Reflect.get(itemsOf(rows[2])[0] ?? {}, "does") ?? {}, "input");
  assertEquals(Reflect.get(input ?? {}, "ids"), ["s1"]);
});

Deno.test("sticky menu: hostile: prototype names and odd ids are plain data", async () => {
  await expectPrototypeUntouched(() => {
    const rows = stickyMenuRows([...PROTOTYPE_WORDS], []);
    assertEquals(rows.length, 4);
    const value: unknown = "s1";
    // A value that is not a list of ids makes no rows.
    assertEquals(stickyMenuRows(Array.isArray(value) ? value : [], []), []);
  });
});

/**
 * A sticky `w` by `h`.
 */
function sticky(w: number, h: number): SceneBlock {
  return {
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("sticky original size: the menu, the drawing and the model agree (#1891)", () => {
  // A square resized by hand and a rectangle resized by hand each go back to the S of its shape.
  for (const [w, h, shape] of [[333, 333, "square"], [710, 470, "rectangle"]] as const) {
    const block = sticky(w, h);
    const model = STICKY.originalSize(block);
    assertEquals(model, stickySize(shape, "S"), `${w} by ${h}`);
    assertEquals(STICKY_DRAWING.originalSize(block), model, `${w} by ${h}: the drawing`);
  }
  // A sticky of no size still has an answer, never a crash.
  assert(STICKY_DRAWING.originalSize(sticky(0, 0)) !== null);
});

Deno.test("sticky author words: the card and the canvas print the catalog's words (#1891)", () => {
  assertEquals(STICKY_AUTHOR_WORDS.unknown, "Unknown");
  assertEquals(STICKY_AUTHOR_WORDS.agent("Scout"), "Agent: Scout");
  assertEquals(authorLabel({ kind: "agent", name: "Scout" }, STICKY_AUTHOR_WORDS), "Agent: Scout");
  // A name that reads as a message argument is printed as it is.
  assertEquals(STICKY_AUTHOR_WORDS.agent("{name}"), "Agent: {name}");
});

/**
 * Which of the Shape submenu's rows are checked, by id.
 */
function checkedShapes(rows: ReturnType<typeof stickyMenuRows>): string[] {
  return itemsOf(rows[2]).filter((item) => Reflect.get(item, "checked") === true).map((item) =>
    item.id
  );
}

Deno.test("sticky menu: the Shape row checks the shape every selected sticky has (#2847)", () => {
  assertEquals(checkedShapes(stickyMenuRows(["a"], ["square"])), ["sticky-shape-square"]);
  assertEquals(checkedShapes(stickyMenuRows(["a"], ["rectangle"])), ["sticky-shape-rectangle"]);
  assertEquals(
    checkedShapes(stickyMenuRows(["a", "b"], ["rectangle", "rectangle"])),
    ["sticky-shape-rectangle"],
  );
  // Both rows always say whether they are on, so the menu draws a check or none on each.
  const items = itemsOf(stickyMenuRows(["a"], ["square"])[2]);
  assertEquals(items.map((item) => Reflect.get(item, "checked")), [true, false]);
});

Deno.test("sticky menu: a mixed selection, no shapes and odd shapes check nothing", () => {
  assertEquals(checkedShapes(stickyMenuRows(["a", "b"], ["square", "rectangle"])), []);
  assertEquals(checkedShapes(stickyMenuRows(["a"], [])), []);
  const odd: unknown = [...PROTOTYPE_WORDS, "", "circle"];
  const hostile = Array.isArray(odd) ? odd.filter((value) => typeof value === "string") : [];
  for (const word of hostile) {
    const shapes = JSON.parse(JSON.stringify([word]));
    assertEquals(checkedShapes(stickyMenuRows(["a"], shapes)), [], word);
  }
});

Deno.test("sticky menu: a sticky's shape is the stored one, else the nearest to its box", () => {
  const stored = JSON.parse('{"stickyShape":"rectangle"}');
  assertEquals(stickyShapesOf([{ style: stored, w: 200, h: 200 }]), ["rectangle"], "stored wins");
  assertEquals(
    stickyShapesOf([{ style: NO_STYLE, w: 710, h: 470 }, { style: NO_STYLE, w: 333, h: 333 }]),
    ["rectangle", "square"],
    "from the box when none is stored",
  );
  assertEquals(stickyShapesOf([{ style: NO_STYLE, w: 0, h: 0 }]), ["square"], "no box at all");
  assertEquals(stickyShapesOf([]), []);
});

Deno.test("sticky menu: an unknown shape or a list unlike the ids checks nothing", () => {
  // An unknown shape must not leave the known one checked: that would pass for a uniform one.
  const odd: unknown = JSON.parse('["square","circle"]');
  const mixed = Array.isArray(odd) ? odd : [];
  assertEquals(checkedShapes(stickyMenuRows(["a", "b"], mixed)), []);
  // Fewer shapes than stickies, or more, say nothing either.
  assertEquals(checkedShapes(stickyMenuRows(["a", "b"], ["square"])), []);
  assertEquals(checkedShapes(stickyMenuRows(["a"], ["square", "square"])), []);
});

Deno.test("sticky shape: the menu, the Shape command and the size cell read one helper", () => {
  const stored = JSON.parse('{"stickyShape":"rectangle"}');
  assertEquals(stickyShapeOfBlock({ style: stored, w: 200, h: 200 }), "rectangle");
  assertEquals(stickyShapeOfBlock({ style: NO_STYLE, w: 710, h: 470 }), "rectangle");
  assertEquals(stickyShapesOf([{ style: NO_STYLE, w: 333, h: 333 }]), ["square"]);
});
