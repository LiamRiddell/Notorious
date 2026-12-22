/**
 * @module
 * Tests of the shape's toolbar (#92): its sections in the reference whiteboard's order, text then
 * shape (its type, the typeface, size and alignment, the text color, border and fill, then Lock);
 * the type menu naming the outline, Mixed over two, its 62 choices each one `board.shape.switch`
 * for every shape in one change, drawn as their outlines and each under its library category
 * (#1029); a held shape dimming it and a shape locked in place offering Unlock alone; the type
 * folding into More as a submenu of categories, each a submenu of its outlines; and the outline
 * icons, drawn from the model's geometry within the kit's limits, registered once. The bar drawn on
 * the board, its type cell named and drawn as the outline and opening the library, is the
 * `Board/ContextToolbar/Shape` stories' (`storybook/harness/shapeToolbarPlays.ts`), in both themes.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE, NOTE, SHAPE_TYPES, shapeOutline, type ShapeType } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import {
  type ComposedSection,
  composeToolbar,
  controlWidth,
  foldedRows,
  type MenuRow,
  styleSections,
  textSections,
  TOOLBAR_METRICS,
} from "@notorious/app/plugin";
import { SHAPE } from "../model.ts";
import {
  ICON_LINE,
  outlineDrawing,
  outlineIcon,
  registerOutlineIcons,
} from "../src/shapeOutlineIcons.ts";
import { SHAPE_TYPE_SECTION } from "../src/shapeToolbar.ts";
import { LIBRARY_OUTLINES } from "../src/basicShapes.ts";
import { pageFeatureIsOn } from "@notorious/app/plugin";
import { SHAPE_VIEW } from "../src/shapeView.ts";
import { composePage } from "@notorious/app/page";
import { SHAPES_PAGE } from "../module.ts";

// The type reads each shape's outline through the shape's definition, which joins the model when
// the page is composed with the plugin, as the app composes it.
composePage([SHAPES_PAGE]);

/**
 * A shape with its defaults filled in, its style as given.
 */
function shape(id: string, style: Readonly<Record<string, unknown>> = NO_STYLE): SceneBlock {
  return {
    id,
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "Plan",
    parent: null,
    collapsed: false,
    style,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The shape's sections composed for `blocks`, `held` naming who holds each.
 */
function composed(
  blocks: readonly SceneBlock[],
  held: (id: string) => string | undefined = () => undefined,
): readonly ComposedSection[] {
  return composeToolbar([{ kind: "shape", sections: SHAPE_VIEW.toolbar, blocks }], {
    editing: false,
    covers: true,
    lockedBy: held,
  });
}

/**
 * The composed section of `id`.
 */
function sectionOf(sections: readonly ComposedSection[], id: string): ComposedSection {
  const found = sections.find((section) => section.id === id);
  assert(found !== undefined, `no section ${id}`);
  return found;
}

/**
 * The rows a composed menu control opens.
 */
function rowsOf(section: ComposedSection): readonly MenuRow[] {
  const does = section.controls[0]?.does;
  assert(does !== undefined && "items" in does, `${section.id} opens no rows`);
  return does.items;
}

Deno.test("shape toolbar: its type, then font, size, the marks, alignment, Link to, text color, border, corners, fill, highlight, then React, Comment and Lock, in the one bar order (ADR-0461)", () => {
  const ids = composed([shape("s")]).map((section) => section.id.split(".").slice(0, 2).join("."));
  assertEquals(ids, [
    "shape.type",
    "style.font",
    "style.size",
    // Bold, as the reference whiteboard's shape bar shows it, then the marks that fold first
    // (#1794).
    "text.marks",
    "text.italic",
    "text.underline",
    "text.strike",
    "style.align",
    // Link to sits beside Align, as the reference whiteboard's Insert link does (ADR-0461).
    "link-to",
    "style.textColor",
    "style.border",
    "style.corners",
    "style.fill",
    // The highlight over its whole text (#211).
    "text.highlight",
    "react",
    "comment",
    "lock",
  ]);
  // Align and Group join for two or more (#89, #188), and Comment stays for several blocks, which
  // pin one thread to the first (comment.md, "As built (#1834)"), all before Lock.
  const two = composed([shape("s"), shape("t")]).map((section) => section.id);
  assertEquals(two.slice(-6), [
    "text.highlight",
    "react",
    "layout.align",
    "group",
    "comment",
    "lock",
  ]);
  // A shape locked in place offers Unlock alone (#136).
  const locked = { ...shape("s"), locked: true };
  assertEquals(composed([locked]).map((section) => section.id), ["react", "comment", "unlock"]);
});

Deno.test("shape toolbar: the type names the outline, Mixed over two, one change per choice", () => {
  const one = sectionOf(composed([shape("s")]), "shape.type");
  assertEquals(one.controls[0]?.state, "rectangle", "a shape naming no outline is a rectangle");
  const rows = rowsOf(one);
  assertEquals(rows.map((row) => row.id), [...SHAPE_TYPES]);
  assertEquals(rows.find((row) => row.id === "circle")?.label, "Oval");
  assertEquals(rows.find((row) => row.id === "circle")?.icon, "ms:shape_circle");
  assertEquals(rows.filter((row) => row.checked === true).map((row) => row.id), ["rectangle"]);
  const two = sectionOf(composed([shape("s", { shape: "star" }), shape("t")]), "shape.type");
  assertEquals(two.controls[0]?.state, "mixed");
  const hexagon = rowsOf(two).find((row) => row.id === "hexagon");
  assertEquals(hexagon?.checked, undefined, "nothing is checked over two outlines");
  assertEquals(hexagon?.does, {
    command: "board.shape.switch",
    each: [{ ids: ["s", "t"], shape: "hexagon" }],
  });
  const both = sectionOf(
    composed([shape("s", { shape: "can" }), shape("t", { shape: "can" })]),
    "shape.type",
  );
  assertEquals(both.controls[0]?.state, "can");
});

Deno.test("shape toolbar: an outline from a newer build or a look-alike reads as a rectangle", () => {
  for (const named of ["blob_of_the_future", "__proto__", "Rectangle", "rectangle​", 7]) {
    const section = sectionOf(composed([shape("s", { shape: named })]), "shape.type");
    assertEquals(section.controls[0]?.state, "rectangle", String(named));
  }
});

Deno.test("shape toolbar: shapes someone else holds dim the type; one held, it acts on the rest", () => {
  const sections = composed([shape("s"), shape("t")], () => "Ada");
  assertEquals(sectionOf(sections, "shape.type").controls[0]?.enabled, { reason: "Held by Ada" });
  const partly = composed([shape("s"), shape("t")], (id) => id === "t" ? "Ada" : undefined);
  const type = sectionOf(partly, "shape.type");
  assertEquals(type.controls[0]?.enabled, true);
  assertEquals(rowsOf(type).find((row) => row.id === "cloud")?.does, {
    command: "board.shape.switch",
    each: [{ ids: ["s"], shape: "cloud" }],
  });
});

Deno.test("shape toolbar: hostile ids pass through as ids and touch no prototype", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = [shape("__proto__"), shape("constructor"), shape("toString")];
    const rows = rowsOf(sectionOf(composed(blocks), "shape.type"));
    assertEquals(rows.find((row) => row.id === "star")?.does, {
      command: "board.shape.switch",
      each: [{ ids: ["__proto__", "constructor", "toString"], shape: "star" }],
    });
  });
});

Deno.test("shape toolbar: the type folds into More as a submenu of categories, each of its outlines", () => {
  const rows = foldedRows([sectionOf(composed([shape("s", { shape: "cloud" })]), "shape.type")]);
  assertEquals(rows.map((row) => [row.id, row.label]), [["shape.type.type", "Shape"]]);
  const does = rows[0]?.does;
  assert(does !== undefined && "items" in does);
  assertEquals(does.items.map((row) => row.label), [
    "Basic",
    "Flowchart",
    "UML",
    "Network",
    "BPMN",
    "Wireframe",
  ]);
  const outlines = does.items.flatMap((row) => "items" in row.does ? row.does.items : []);
  assertEquals(outlines.length, SHAPE_TYPES.length, "every outline once");
  // Each submenu holds one category, within the kit's 64; the cloud is checked under Basic.
  for (const row of does.items) {
    assert("items" in row.does && row.does.items.length <= 64, row.label);
  }
  const basic = does.items[0]?.does;
  assert(basic !== undefined && "items" in basic);
  assertEquals(basic.items.find((row) => row.checked === true)?.id, "cloud");
  assertEquals(outlines.find((row) => row.id === "flow_chart_decision")?.does, {
    command: "board.shape.switch",
    each: [{ ids: ["s"], shape: "flow_chart_decision" }],
  });
  const [type] = SHAPE_TYPE_SECTION.controls;
  assert(type !== undefined);
  assertEquals(controlWidth(type), TOOLBAR_METRICS.dropdown, "a glyph and a chevron");
});

Deno.test("shape toolbar: each outline names its library category and its words", () => {
  const rows = rowsOf(sectionOf(composed([shape("s")]), "shape.type"));
  const [type] = SHAPE_TYPE_SECTION.controls;
  assert(type !== undefined && "choices" in type.action);
  assertEquals(type.action.library, { search: "Search shapes", recent: "shape" });
  const categories = new Map(type.action.choices.map((choice) => [choice.id, choice.category]));
  assertEquals(rows.map((row) => row.id), [...SHAPE_TYPES], "the rows stay in protocol order");
  assertEquals(categories.get("rectangle"), "Basic");
  assertEquals(categories.get("flow_chart_decision"), "Flowchart");
  assertEquals(categories.get("uml_class"), "UML");
  assertEquals(categories.get("network_router"), "Network");
  assert(type.action.choices.every((choice) => choice.category !== undefined));
  assertEquals(
    type.action.choices.find((choice) => choice.id === "rhombus")?.keywords,
    ["diamond"],
  );
});

Deno.test("outline icons: each outline drawn within the kit's limits, from its geometry", () => {
  for (const each of SHAPE_TYPES) {
    const { d, filled } = outlineDrawing(each);
    assert(d.length > 0, `${each} draws something`);
    assert(d.length <= 20_000 && filled.length <= 20_000, `${each} under the kit's limit`);
    assert(/^[MLZ0-9 -]+$/.test(d), `${each} is path commands and numbers only`);
    const numbers = d.match(/-?\d+/g)?.map(Number) ?? [];
    const xs = numbers.filter((_, index) => index % 2 === 0);
    const ys = numbers.filter((_, index) => index % 2 === 1);
    // Inside Material's box, the line's half width past the outline at most.
    assert(Math.min(...xs) >= -ICON_LINE && Math.max(...xs) <= 960 + ICON_LINE, `${each} across`);
    assert(Math.min(...ys) >= -960 - ICON_LINE && Math.max(...ys) <= ICON_LINE, `${each} down`);
    assertEquals(outlineIcon(each), `ms:shape_${each}`);
    assert(Nui.Icon.has(outlineIcon(each)), `${each} registered`);
  }
  // Each outline's drawing is its own, but seven are drawn as another: a flowchart process is a
  // rectangle, a connector and a start event a circle, both databases a can, and the curly notes
  // are braces.
  const same: [ShapeType, ShapeType][] = [
    ["flow_chart_process", "rectangle"],
    ["flow_chart_connector", "circle"],
    ["bpmn_start_event", "circle"],
    ["flow_chart_magnetic_disk", "can"],
    ["network_database", "can"],
    ["flow_chart_note_curly_left", "left_brace"],
    ["flow_chart_note_curly_right", "right_brace"],
  ];
  const others = SHAPE_TYPES.filter((each) => !same.some(([copy]) => copy === each));
  assertEquals(new Set(others.map((each) => outlineDrawing(each).d)).size, others.length);
  for (const [copy, of] of same) {
    assertEquals(shapeOutline(copy, 200, 100, 0).path, shapeOutline(of, 200, 100, 0).path, copy);
  }
  // A second registration adds nothing: the kit keeps the first drawing for a name.
  assertEquals(registerOutlineIcons(), 0);
});

Deno.test("shape toolbar: its text takes no link and no lists, and the text color and highlight", () => {
  // As in the reference whiteboard (#211).
  const ids = textSections(SHAPE).map((section) => section.id);
  assert(!ids.includes("edit.link") && !ids.includes("edit.lists"));
  assert(ids.includes("edit.textColor") && ids.includes("edit.highlight"));
});

Deno.test("shape toolbar: its Corners are the shared section, and its border a note's", () => {
  // So a shape selected with an image or a note keeps one section for each; the image's Corners
  // are the same shared section (the app's the reference whiteboard toolbar test).
  const ids = (style: typeof SHAPE.style) => styleSections(style).map((section) => section.id);
  assert(ids(SHAPE.style).some((id) => id.startsWith("style.corners")));
  const noteBorder = ids(NOTE.style).find((id) => id.startsWith("style.border"));
  assert(noteBorder !== undefined && ids(SHAPE.style).includes(noteBorder));
});

Deno.test("shape toolbar: the type menu is a card of the nine while the library is held (#1801)", () => {
  const [type] = SHAPE_TYPE_SECTION.controls;
  assert(type !== undefined, "the type control");
  const action = type.action;
  assert("choices" in action, "a menu of choices");
  // Held, as the alpha ships, a grid of the nine with no library; opened, the whole library.
  const held = !pageFeatureIsOn(LIBRARY_OUTLINES);
  assertEquals(action.shows, held ? "grid" : "chosen");
  assertEquals("library" in action, !held);
  const offered = action.choices.filter((choice) => choice.feature === undefined).map((choice) =>
    choice.id
  );
  assertEquals(offered.length, 9, offered.join(" "));
});
