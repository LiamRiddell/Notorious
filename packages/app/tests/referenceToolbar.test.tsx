/**
 * @module
 * Tests of the context toolbar in the reference whiteboard's shape (ADR-0076): the bar's groups and
 * their widths, each style item's cell (a ring for a border, a filled circle for a fill, the
 * typeface's name, the size with its steppers, the alignment's glyph), the parts of the style
 * popover each item opens and the field each choice sets, the menus of typefaces, sizes and
 * alignments and how a row's value is read back (hostile values are no choice), and the bar drawn
 * with full-height rules only where the group changes.
 */
import { STICKY } from "#sticky-page";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import {
  BORDER_STYLES,
  NO_STYLE,
  NOTE,
  OPACITY_SHAPE,
  type StyleDeclarations,
} from "@notorious/model/blocks";
import { type InstanceHost, KindInstances } from "../src/blocks/kindInstances.ts";
import {
  barWidth,
  type ComposedSection,
  composeToolbar,
  controlWidth,
  groupRuns,
  type StyleTarget,
  TOOLBAR_METRICS,
} from "../src/blocks/selectionToolbar.ts";
import type { StyleItem } from "../src/blocks/shared/contract.ts";
import { COLLAPSE_SECTION } from "../src/blocks/shared/sections.ts";
import { styleSections } from "../src/blocks/shared/styleSections.ts";
import { CanvasInsets } from "../src/canvasInsets.ts";
import { ContextToolbar } from "../src/contextToolbar.tsx";
import { ContextToolbarPresenter, type ToolbarHost } from "../src/contextToolbarPresenter.ts";
import {
  choiceField,
  menuRows,
  popoverParts,
  rowChoice,
  type StylePorts,
} from "../src/stylePanel.tsx";
import { popupId } from "../src/toolbarCells.tsx";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * A kind's sections composed for `blocks` of it.
 */
function composed(kind: string, blocks: readonly SceneBlock[]): readonly ComposedSection[] {
  const sections = kind === "sticky"
    ? styleSections(STICKY.style)
    : [...styleSections(NOTE.style), COLLAPSE_SECTION];
  // The reaction button every block takes is tested on its own, so these bars leave it out.
  return composeToolbar([{ kind, sections, blocks }], {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
  }).filter((section) => section.id !== "react" && section.id !== "comment");
}

/**
 * The style target of a composed note's item of `panel` (and `color`, for the color items).
 */
function noteTarget(panel: string, color: string | null = null): StyleTarget {
  for (const section of composed("note", [block("n1", "note")])) {
    const target = section.controls[0]?.panel;
    if (target?.item.panel === panel && (color === null || target.item.color === color)) {
      return target;
    }
  }
  throw new Error(`no note item ${panel}`);
}

Deno.test("The reference whiteboard bar: groups run font, text style, appearance, then each on its own", () => {
  const runs = groupRuns(composed("note", [block("n1", "note")]));
  assertEquals(runs.map((run) => run.map((section) => section.group)), [
    ["font", "font"],
    ["text"],
    ["appearance", "appearance", "appearance"],
    ["collapse"],
  ]);
  assertEquals(groupRuns([]), []);
  // A group split by another is two runs, never joined across it.
  const [font, , align] = composed("note", [block("n1", "note")]);
  assert(font !== undefined && align !== undefined);
  assertEquals(groupRuns([font, align, font]).length, 3);
});

Deno.test("The reference whiteboard bar: cells are the kit's widths and the bar adds the rules between groups", () => {
  const sticky = composed("sticky", [block("s1", "sticky")]);
  const widths = sticky.flatMap((section) =>
    section.controls.map((entry) => controlWidth(entry.control))
  );
  assertEquals(widths, [112, 64, 52, 40], "font, size, align, color");
  const metrics = TOOLBAR_METRICS;
  // Three runs and More: the cells, a gap inside the font run, a rule with its gap and margin
  // either side after each run.
  const expected = 2 * metrics.inset + 112 + metrics.gap + 64 + 52 + 40 + metrics.tool +
    3 * (2 * (metrics.gap + metrics.ruleMargin) + metrics.rule);
  // The kit's geometry: 40 cells 2 apart, 4 at each end, 4 clear either side of a rule.
  assertEquals([metrics.tool, metrics.gap, metrics.inset, metrics.gap + metrics.ruleMargin], [
    40,
    2,
    4,
    4,
  ]);
  assertEquals(barWidth(sticky), expected);
  assertEquals(barWidth([]), 2 * metrics.inset + metrics.tool, "More alone");
  assertEquals(controlWidth(COLLAPSE_SECTION.controls[0] ?? fail()), metrics.tool);
});

/**
 * Fails a test that reached a value it should not have.
 */
function fail(): never {
  throw new Error("missing");
}

Deno.test("style popover: each item shows the reference whiteboard's parts for what it sets", () => {
  assertEquals(popoverParts(noteTarget("stroke").item), [
    "line",
    "thickness",
    "opacity",
    "brand",
    "colors",
  ]);
  assertEquals(popoverParts(noteTarget("color", "fill").item), ["opacity", "brand", "colors"]);
  assertEquals(popoverParts(noteTarget("color", "textColor").item), [
    "opacity",
    "brand",
    "colors",
  ]);
  const sticky = composed("sticky", [block("s1", "sticky")]).at(-1)?.controls[0]?.panel;
  assert(sticky !== undefined);
  // A sticky takes brand and custom colors too (#1800), its brand colors first.
  assertEquals(
    popoverParts(sticky.item),
    ["brand", "colors"],
    "a sticky's brand colors and colors",
  );
});

Deno.test("style popover: a choice sets its item's field, or nothing it does not take", () => {
  const border = noteTarget("stroke").item;
  assertEquals(choiceField(border, { part: "color", value: "pink" }), "border");
  assertEquals(choiceField(border, { part: "line", value: "dashed" }), "borderStyle");
  assertEquals(choiceField(border, { part: "thickness", value: 4 }), "borderWidth");
  assertEquals(choiceField(border, { part: "opacity", value: 0.5 }), "borderOpacity");
  const fill = noteTarget("color", "fill").item;
  assertEquals(choiceField(fill, { part: "opacity", value: 0.5 }), "fillOpacity");
  assertEquals(choiceField(fill, { part: "line", value: "dashed" }), null, "a fill takes no line");
  assertEquals(choiceField(fill, { part: "thickness", value: 2 }), null);
});

Deno.test("style menus: rows per choice, the value now checked, a rule between fields", () => {
  const font = menuRows(noteTarget("font"));
  assertEquals(font.map((row) => [row.label, row.checked]).slice(0, 7), [
    ["Bricolage Grotesque", false],
    ["Inter", false],
    ["Noto Sans", false],
    ["Noto Serif", false],
    ["Lora", false],
    ["Playfair Display", false],
    ["DM Mono", true],
  ]);
  assertEquals(font.length, 14, "every typeface of the closed list");
  const align = menuRows(noteTarget("align"));
  assertEquals(align.map((row) => row.type), [
    "radio",
    "radio",
    "radio",
    "separator",
    "radio",
    "radio",
    "radio",
  ]);
  const size = menuRows(noteTarget("size"));
  assertEquals(size.find((row) => row.checked === true)?.label, "14", "the note's 14");
  assertEquals(size[0]?.label, "10", "a note takes no Auto");
});

Deno.test("style menus: a row's value reads back as its field and choice, hostile ones as none", async () => {
  const size = noteTarget("size").item;
  assertEquals(rowChoice(size, "fontSize:18"), { field: "fontSize", value: 18 });
  assertEquals(rowChoice(size, "fontSize:auto"), null, "a note takes no Auto");
  assertEquals(rowChoice(noteTarget("font").item, "fontFamily:serif"), {
    field: "fontFamily",
    value: "serif",
  });
  const align: StyleItem = noteTarget("align").item;
  assertEquals(rowChoice(align, "verticalAlign:bottom"), {
    field: "verticalAlign",
    value: "bottom",
  });
  await expectPrototypeUntouched(() => {
    for (const hostile of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "fontSize:1e3", "fill:pink"]) {
      assertEquals(rowChoice(size, hostile), null, hostile);
      assertEquals(rowChoice(align, `textAlign:${hostile}`), null, hostile);
    }
  });
});

Deno.test("style cells: each popup has its own short id the kit takes", () => {
  const ids = ["font", "size", "align"].map((panel) => popupId(noteTarget(panel)));
  const colors = ["fill", "border", "textColor"].map((color) =>
    popupId(noteTarget(color === "border" ? "stroke" : "color", color))
  );
  assertEquals([...ids, ...colors], [
    "style-font",
    "style-size",
    "style-align",
    "style-fill",
    "style-border",
    "style-textColor",
  ]);
  for (const id of [...ids, ...colors]) assert(/^[a-z][A-Za-z-]{0,63}$/.test(id), id);
});

/**
 * A host with one selected note of `style`.
 */
function noteHost(style: SceneBlock["style"]): InstanceHost {
  return {
    selection: () => ["n1"],
    block: (id) => id === "n1" ? block("n1", "note", { style }) : undefined,
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
    later: () => () => {},
  };
}

/**
 * A page host for the presenter that never needs a clock.
 */
const PAGE: ToolbarHost = {
  viewport: () => ({ width: 1_200, height: 800 }),
  neighbors: () => [],
  origin: () => ({ x: 0, y: 0 }),
  later: () => () => {},
  laidOut: (callback) => (callback(), () => {}),
  now: () => 0,
  reducedMotion: () => true,
};

/**
 * Ports that record what would be set.
 */
const PORTS: StylePorts = {
  previewStyle: () => {},
  restyle: () => {},
  recentColors: () => [],
};

/**
 * The bar drawn to markup for one note of `style`.
 */
function noteBar(style: SceneBlock["style"]): string {
  const instances = new KindInstances(noteHost(style));
  instances.selectionChanged();
  instances.flush();
  return renderToStaticMarkup(
    <ContextToolbar
      instances={instances}
      presenter={new ContextToolbarPresenter(PAGE, new CanvasInsets())}
      edits={null}
      lockedBy={() => undefined}
      run={() => {}}
      more={() => {}}
      styles={PORTS}
    />,
  );
}

Deno.test("The reference whiteboard bar: a note's border is a ring and its fill a circle, each its own button", () => {
  const html = noteBar({ fill: "light_yellow", border: "orange" });
  // A rule after each group: Edit (#54), font, text style, appearance, folding, the reaction
  // button, Add comment (#208) and Lock (#136), in the reference whiteboard's order.
  assertEquals(html.split('class="nui-context-toolbar__rule"').length - 1, 8, "eight rules");
  assertStringIncludes(html, 'data-ring-button="orange"');
  assertStringIncludes(html, "var(--board-color-orange)");
  assertStringIncludes(html, 'data-swatch-button="light_yellow"');
  assertStringIncludes(html, "var(--board-color-light-yellow)");
  const dialogs = html.split('aria-haspopup="dialog"').length - 1;
  assertEquals(dialogs, 3, "text color, border and fill open the style popover");
  const menus = html.split('aria-haspopup="menu"').length - 1;
  assertEquals(menus, 6, "switch type, font, size, align, reaction and More open menus");
  assertStringIncludes(html, ">DM Mono<", "the note's typeface by name");
  assertStringIncludes(html, 'aria-label="Increase font size"');
  assertStringIncludes(html, 'role="toolbar"');
  assertStringIncludes(html, "data-selection-tools");
});

Deno.test("The reference whiteboard bar: no color draws the kit's diagonal, an auto border a strong edge", () => {
  const none = noteBar({ fill: "none" });
  assertStringIncludes(none, 'data-swatch-button="none" data-none="true"');
  const auto = noteBar({});
  assertStringIncludes(auto, 'data-ring-button="auto"');
  assertStringIncludes(auto, "var(--border-strong)");
});

/**
 * An image's style as the images plugin declares it (#180, ADR-0124, ADR-0388): a border, none
 * until one is chosen, with its opacity, dash and thickness, and its corners' radius.
 */
const PICTURE_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  border: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "none",
  },
  borderOpacity: OPACITY_SHAPE,
  borderStyle: { type: "choice", group: "shape", choices: BORDER_STYLES, default: "solid" },
  borderWidth: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 24,
    step: 1,
    auto: false,
    default: 2,
  },
  cornerRadius: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 100,
    step: 1,
    auto: false,
    default: 0,
  },
});

Deno.test("style popover: Corners is its own item, an image's and a shape's alike (#180)", () => {
  const imageBar = composeToolbar([{
    kind: "image",
    sections: styleSections(PICTURE_STYLE),
    blocks: [block("i1", "image")],
  }], { editing: false, covers: true, lockedBy: () => undefined });
  const items = imageBar.flatMap((section) => section.controls).flatMap((control) =>
    control.panel === undefined ? [] : [control.panel.item]
  );
  const corners = items.find((item) => item.panel === "corners");
  const border = items.find((item) => item.panel === "stroke");
  assert(corners !== undefined && border !== undefined, "an image's Corners and Border");
  assertEquals(popoverParts(corners), ["corners"], "the slider alone, no colors");
  assertEquals(choiceField(corners, { part: "corners", value: 12 }), "cornerRadius");
  assertEquals(choiceField(corners, { part: "color", value: "blue" }), null);
  assertEquals(popoverParts(border), ["line", "thickness", "opacity", "brand", "colors"]);
  // An image's Corners are a section of its own, which a shape's shares (the shapes plugin's
  // toolbar test); a note has none, and its border stays the shape's.
  const ids = (style: StyleDeclarations) => styleSections(style).map((section) => section.id);
  assert(ids(PICTURE_STYLE).some((id) => id.startsWith("style.corners")));
  assertEquals(ids(NOTE.style).some((id) => id.startsWith("style.corners")), false);
  assert(ids(NOTE.style).some((id) => id.startsWith("style.border")));
});
