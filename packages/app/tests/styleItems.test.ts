/**
 * @module
 * Tests of the style items on the context toolbar (#202, #214): each kind's items come from its
 * declaration, a sticky's color is a circle of the color now and its popover offers the sixteen
 * sticky colors alone, a mixed selection reads `mixed`, folding an item into More gives a row per
 * choice each running one `board.block.style` for the whole selection, and a choice from the
 * popover runs one command for every selected block, keeping a custom color in Recent.
 */
import { STICKY } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE, NOTE, STICKY_COLORS, type StylePatch } from "@notorious/model/blocks";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import type { ActionTarget, MenuRow, StyleItem } from "../src/blocks/shared/contract.ts";
import {
  FONT_SIZE_STEPS,
  fontSizeStep,
  selectionValue,
  selectionValues,
  styleRows,
  styleSections,
} from "../src/blocks/shared/styleSections.ts";
import { BoardStyles } from "../src/boardStyles.ts";

/**
 * A block with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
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
 * Three stickies, the last of them pink.
 */
const THREE = [
  block("s1", "sticky"),
  block("s2", "sticky"),
  block("s3", "sticky", { style: { fill: "pink" } }),
];

/**
 * The sticky's color section, composed for `blocks`.
 */
function stickyColor(blocks: readonly SceneBlock[]) {
  const color = styleSections(STICKY.style).find((section) =>
    section.id === "style.fill.sticky.custom"
  );
  assert(color !== undefined);
  const [composed] = composeToolbar([{ kind: "sticky", sections: [color], blocks }], {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
  });
  const control = composed?.controls[0];
  assert(control !== undefined);
  return control;
}

Deno.test("style items: each kind's items come from its declaration, in the reference whiteboard's order", () => {
  const labels = (style: typeof NOTE.style) =>
    styleSections(style).map((section) => section.controls[0]?.label);
  assertEquals(labels(NOTE.style), ["Font", "Font size", "Align", "Text color", "Border", "Fill"]);
  assertEquals(labels(STICKY.style), ["Font", "Font size", "Align", "Color"]);
  assertEquals(styleSections({}).length, 0, "a kind that takes no style offers none");
  // Two kinds declaring an item alike share one section object.
  assert(styleSections(NOTE.style)[0] === styleSections(NOTE.style)[0]);
  // Font and size share the font group; text color, border and fill the appearance group.
  assertEquals(styleSections(NOTE.style).map((section) => section.group), [
    "font",
    "font",
    "text",
    "appearance",
    "appearance",
    "appearance",
  ]);
  const orders = styleSections(NOTE.style).map((section) => section.order);
  assertEquals(orders, [...orders].sort((one, other) => one - other), "left to right");
});

Deno.test("style items: the type size steps through the kit's sizes, Auto from 14, none past the ends", () => {
  assertEquals([fontSizeStep(14, 1), fontSizeStep(14, -1)], [18, 12]);
  assertEquals([fontSizeStep("auto", 1), fontSizeStep("mixed", -1)], [18, 12]);
  assertEquals([fontSizeStep(288, 1), fontSizeStep(10, -1)], [null, null], "nothing past the ends");
  assertEquals([fontSizeStep(15, 1), fontSizeStep(15, -1)], [18, 14], "between steps");
  // A size outside the steps steps back inside them, never further out.
  assertEquals([fontSizeStep(8, -1), fontSizeStep(8, 1)], [null, 10]);
  assertEquals([fontSizeStep(500, 1), fontSizeStep(500, -1)], [null, 288]);
  assertEquals([fontSizeStep(1000, -1), fontSizeStep(-5, 1), fontSizeStep(0, -1)], [288, 10, null]);
  for (const odd of [Number.NaN, Infinity, -Infinity, "__proto__", null, {}, "12"]) {
    assertEquals([fontSizeStep(odd, 1), fontSizeStep(odd, -1)], [18, 12], String(odd));
  }
  assertEquals(FONT_SIZE_STEPS.at(-1), 288, "the protocol's largest size");
});

Deno.test("style items: a sticky's color is the sixteen colors and custom ones (#1800), never none", () => {
  const control = stickyColor(THREE.slice(0, 2));
  const panel = control.panel;
  assert(panel !== undefined);
  assertEquals(control.state, "light_yellow", "a new sticky is light yellow");
  assertEquals([panel.item.palette, panel.item.allowCustom, panel.item.allowNone], [
    "sticky",
    true,
    false,
  ]);
  assertEquals([panel.item.swatch, panel.ids], [true, ["s1", "s2"]]);
  const mixed = stickyColor(THREE);
  assertEquals(mixed.state, "mixed");
  assertEquals(mixed.panel?.colors, ["light_yellow", "pink"], "a mixed circle is drawn split");
});

/**
 * A note's section of `panel`, its one control's style item.
 */
function noteItem(panel: string) {
  const action = styleSections(NOTE.style).find((section) =>
    section.controls[0]?.action !== undefined && "style" in section.controls[0].action &&
    section.controls[0].action.style.panel === panel
  )?.controls[0]?.action;
  assert(action !== undefined && "style" in action);
  return action.style;
}

Deno.test("style items: folded into More, a row per choice runs one style for the selection", () => {
  const rows = styleRows(stickyColor(THREE).panel?.item ?? fail(), THREE);
  assertEquals(rows.map((row) => row.id), STICKY_COLORS.map((color) => `fill.${color}`));
  const pink = rows.find((row) => row.label === "Pink");
  assertEquals(pink?.checked, undefined, "a mixed selection checks no row");
  assertEquals(pink?.does, {
    command: "board.block.style",
    input: { ids: ["s1", "s2", "s3"], patch: { fill: "pink" } },
  });
  const note = [block("n1", "note")];
  const checked = (item: StyleItem) =>
    styleRows(item, note).map((row: MenuRow) => [row.label, row.checked === true]);
  // A note's border folds as its three styles and its two sweeps (#558), its font as its typefaces.
  assertEquals(checked(noteItem("stroke")), [
    ["Solid", true],
    ["Dashed", false],
    ["Dotted", false],
    ["Gradient", false],
    ["Turbo (turning)", false],
  ]);
  const faces = checked(noteItem("font"));
  assertEquals(faces.length, 14, "every typeface of the closed list");
  assertEquals(faces.filter(([, on]) => on), [["DM Mono", true]], "the note's own mono");
  // Its alignments across and down, then the sizes, each row one change.
  assertEquals(checked(noteItem("align")).map(([label]) => label), [
    "Align left",
    "Align center",
    "Align right",
    "Align top",
    "Align middle",
    "Align bottom",
  ]);
  const sizes = styleRows(noteItem("size"), note);
  assertEquals(sizes.map((row) => row.label), FONT_SIZE_STEPS.map((size) => `${size}`));
  assertEquals(sizes[0]?.does, {
    command: "board.block.style",
    input: { ids: ["n1"], patch: { fontSize: 10 } },
  });
  // A sticky's size starts with Auto, checked for a new sticky.
  const stickySize = styleSections(STICKY.style).find((section) => section.id.includes("auto"));
  const action = stickySize?.controls[0]?.action;
  assert(action !== undefined && "style" in action);
  assertEquals(styleRows(action.style, THREE.slice(0, 1))[0], {
    id: "fontSize.auto",
    label: "Auto",
    checked: true,
    does: { command: "board.block.style", input: { ids: ["s1"], patch: { fontSize: "auto" } } },
  });
});

/**
 * Fails a test that reached a value it should not have.
 */
function fail(): never {
  throw new Error("no sticky color item");
}

Deno.test("style items: values read through each kind, hostile styles read as defaults", async () => {
  await expectPrototypeUntouched(() => {
    const hostile = [
      block("a", "sticky", { style: JSON.parse('{"__proto__": {"fill": "white"}}') }),
      block("b", "sticky", { style: Reflect.apply(Object, undefined, [{ fill: "white" }]) }),
      block("c", "__proto__", { style: { fill: "pink" } }),
    ];
    assertEquals(selectionValue(hostile, "fill"), "light_yellow");
    assertEquals(selectionValues(hostile, "fill"), ["light_yellow"]);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(selectionValue([block("x", word)], "fill"), undefined, word);
    }
  });
  assertEquals(selectionValue([], "fill"), undefined);
});

Deno.test("style items: a choice runs one board.block.style and keeps a custom color in Recent", () => {
  const runs: ActionTarget[] = [];
  const previews: (StylePatch | null)[] = [];
  const styles = new BoardStyles({
    previewStyle: (_ids, patch) => previews.push(patch),
    runAction: (target) => runs.push(target),
  });
  styles.previewStyle(["s1"], { fill: "#ABC", bogus: 1 });
  styles.previewStyle(["s1"], null);
  assertEquals(previews, [{}, null], "a preview that is no patch shows nothing");
  styles.previewStyle(["s1"], { fill: "pink" });
  assertEquals(previews.at(-1), { fill: "pink" });
  styles.restyle(["s1", "s2", "s3"], { fill: "pink" });
  assertEquals(runs, [{
    command: "board.block.style",
    input: { ids: ["s1", "s2", "s3"], patch: { fill: "pink" } },
  }]);
  assertEquals(styles.recentColors(), [], "a palette color is not a recent custom color");
  for (let index = 0; index < 10; index++) {
    styles.restyle(["n1"], { fill: `#00000${index}` });
  }
  styles.restyle(["n1"], { fill: "#000003" });
  assertEquals(styles.recentColors().length, 8);
  assertEquals(styles.recentColors()[0], "#000003");
});
