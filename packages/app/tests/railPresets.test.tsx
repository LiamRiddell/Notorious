/**
 * The Pen flyout's presets (#1100, ../src/blocks/shared/penPresets.ts, ../src/railPresets.ts,
 * ../src/penStripEntries.ts, ADR-0469). Ordinary: the open Pen flyout's strip ends with three dots
 * for the tool in use; a press on a dot chooses it and picks the tool; a second press on it within
 * half a second opens the editor; the editor sets a color or a thickness through
 * `app.pen.preset.set` and the pressure through `app.pen.pressure.set`; the next line takes the
 * chosen preset's style. Boundary: no
 * presets, no section; the highlighter shows its own three; the eraser shows the pen's. Hostile:
 * prototype words and look-alike ids press nothing, an editor id out of the palette is refused,
 * a slot past the third is no preset, and a corrupt source gives the defaults.
 */
import "./strokeStandIn.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { DEFAULT_PEN_PRESETS, type PenPresets } from "@notorious/protocol";
import {
  colorId,
  connectPenPresets,
  currentPenPresets,
  DONE_ROW,
  drawsWithPreset,
  editorSections,
  penStyleFor,
  presetId,
  presetOfId,
  presetToolOf,
  PRESSURE_ROW,
  readEdit,
  widthId,
} from "../src/blocks/shared/penPresets.ts";
import { type LastPress, type PresetContext, pressPreset } from "../src/railPresets.ts";
import { dotSize, penStripEntries } from "../src/penStripEntries.ts";
import { ToolRail } from "../src/toolRail.tsx";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

/**
 * The presets with the pen's second preset replaced.
 */
const CUSTOM: PenPresets = {
  ...DEFAULT_PEN_PRESETS,
  pen: DEFAULT_PEN_PRESETS.pen.map((preset, slot) =>
    slot === 1 ? { color: "#a1b2c3", width: 9 } : preset
  ),
  chosen: { pen: 1, highlighter: 2 },
};

Deno.test("pen presets: the next line takes the chosen preset's ink and width", () => {
  connectPenPresets(() => undefined);
  assertEquals(penStyleFor("pen"), { pen: "pen", borderWidth: 4 });
  assertEquals(penStyleFor("highlighter"), {
    pen: "highlighter",
    border: "yellow",
    borderWidth: 16,
  });
  connectPenPresets(() => CUSTOM);
  try {
    assertEquals(penStyleFor("pen"), { pen: "pen", border: "#a1b2c3", borderWidth: 9 });
    assertEquals(penStyleFor("highlighter"), {
      pen: "highlighter",
      border: "light_pink",
      borderWidth: 16,
    });
    // Anything that is no tool draws with the pen, a prototype word included.
    for (const word of [undefined, "eraser", "lasso", ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(penStyleFor(word), penStyleFor("pen"), String(word));
    }
  } finally {
    connectPenPresets(() => undefined);
  }
  assertEquals(currentPenPresets(), DEFAULT_PEN_PRESETS);
});

Deno.test("pen presets: ids name a preset only when they are exactly preset:0 to preset:2", () => {
  for (const slot of [0, 1, 2]) assertEquals(presetOfId(presetId(slot)), slot);
  for (
    const id of [
      "preset:3",
      "preset:9",
      "preset:-1",
      "preset:01",
      "preset:",
      "preset:edit",
      "Preset:1",
      "preset:1 ",
      "preset：1",
      "pen",
      "",
      ...PROTOTYPE_WORDS,
    ]
  ) assertEquals(presetOfId(id), null, id);
  assertEquals(presetToolOf("highlighter"), "highlighter");
  for (const word of [undefined, "pen", "eraser", "Highlighter", ...PROTOTYPE_WORDS]) {
    assertEquals(presetToolOf(word), "pen", String(word));
  }
  assert(drawsWithPreset("pen") && drawsWithPreset("highlighter"));
  assert(!drawsWithPreset("eraser") && !drawsWithPreset("constructor"));
});

/**
 * The strip's entries for the pen slot.
 */
function stripOf(
  presets: PenPresets | undefined,
  value: string | undefined,
  theme: "light" | "dark" = "light",
) {
  const slot = RAIL_SLOTS.find((entry) => entry.id === "stroke");
  assert(slot !== undefined);
  const view = presets === undefined ? undefined : { presets, tool: presetToolOf(value), theme };
  return penStripEntries(slot, { value, smart: undefined, presets: view });
}

Deno.test("pen presets: the strip is the tools, a rule, then three dots for the tool in use", () => {
  const entries = stripOf(CUSTOM, undefined);
  assertEquals(entries.map((entry) => entry.kind === "rule" ? "rule" : entry.id), [
    "pen",
    "highlighter",
    "eraser",
    "precise-eraser",
    "lasso",
    "rule",
    "preset:0",
    "preset:1",
    "preset:2",
  ]);
  const second = entries.find((entry) => entry.kind === "preset" && entry.slot === 1);
  assertEquals(second?.kind === "preset" ? second.color : "", "#a1b2c3");
  assertStringIncludes(JSON.stringify(second), "Preset 2: #a1b2c3, 9 wide");
  // The chosen preset is the only dot pressed, and the pen is the tool in use.
  const pressed = entries.flatMap((entry) =>
    entry.kind === "rule" || !entry.active ? [] : [entry.id]
  );
  assertEquals(pressed, ["pen", "preset:1"]);
  // The highlighter shows its own three.
  const highlighter = stripOf(CUSTOM, "highlighter", "dark");
  assertStringIncludes(JSON.stringify(highlighter), "16 wide");
  assertEquals(
    highlighter.flatMap((entry) => entry.kind !== "rule" && entry.active ? [entry.id] : []),
    ["highlighter", "preset:2"],
  );
  // With an eraser or the lasso in use, no preset is marked.
  for (const value of ["eraser", "lasso"]) {
    const marked = stripOf(CUSTOM, value).flatMap((entry) =>
      entry.kind === "preset" && entry.active ? [entry.id] : []
    );
    assertEquals(marked, [], value);
  }
});

Deno.test("pen presets: without presets the strip has no rule and no dots", () => {
  const entries = stripOf(undefined, "pen");
  assert(entries.every((entry) => entry.kind === "tool"));
  assertEquals(entries.length, 5);
});

Deno.test("pen presets: a dot grows with its thickness, and nonsense reads as the thinnest", () => {
  assertEquals([1, 2, 3, 4, 6, 8, 12, 16, 24].map(dotSize), [
    "space-2",
    "space-2",
    "space-3",
    "space-3",
    "space-4",
    "space-4",
    "space-5",
    "space-5",
    "space-6",
  ]);
  for (const width of [NaN, -5, 0, -Infinity]) assertEquals(dotSize(width), "space-2");
  assertEquals(dotSize(Infinity), "space-6");
});

Deno.test("hostile: a prototype word as the kept choice draws the pen's strip", () => {
  for (const word of PROTOTYPE_WORDS) {
    const entries = stripOf(CUSTOM, word);
    assertEquals(entries.filter((entry) => entry.kind === "preset").length, 3, word);
    assert(!entries.some((entry) => entry.kind === "tool" && entry.active), word);
  }
});

Deno.test("pen presets: the editor offers the theme ink and the palette, and nine thicknesses", () => {
  const view = { presets: CUSTOM, tool: "pen" as const, theme: "light" as const };
  const [colors, widths, done] = editorSections(view, 0);
  assertEquals(colors?.kind, "swatches");
  const colorItems = colors?.items;
  assert(Array.isArray(colorItems));
  const names = colorItems.map((item) => typeof item === "string" ? item : item.id);
  assertEquals(names[0], "color:auto");
  assert(names.includes("color:light_yellow"));
  assertEquals(new Set(names).size, names.length);
  const widthItems = widths?.items;
  assert(Array.isArray(widthItems));
  assertEquals(widthItems.length, 9);
  assertStringIncludes(JSON.stringify(widths), '"hint":"Chosen"');
  // The pen's pressure and Done end the editor; the pressure row says On or Off.
  assertStringIncludes(JSON.stringify(done), DONE_ROW);
  assertStringIncludes(JSON.stringify(done), PRESSURE_ROW);
  assertStringIncludes(JSON.stringify(done), '"hint":"On"');
  assertStringIncludes(
    JSON.stringify(editorSections({ ...view, presets: { ...CUSTOM, pressure: false } }, 0)),
    '"hint":"Off"',
  );
  assertEquals(readEdit(colorId("red")), { color: "red" });
  assertEquals(readEdit(colorId("auto")), { color: "auto" });
  assertEquals(readEdit(widthId(8)), { width: 8 });
  for (
    const id of [
      "color:#ff0000",
      "color:",
      "color:nope",
      "color:Red",
      "color:ｒed",
      "width:5",
      "width:25",
      "width:08",
      "width:",
      "width:1e1",
      DONE_ROW,
      ...PROTOTYPE_WORDS.map((word) => `color:${word}`),
      ...PROTOTYPE_WORDS,
    ]
  ) assertEquals(readEdit(id), null, id);
});

/**
 * A press context that records what it was told.
 */
function context(
  over: Partial<PresetContext> = {},
  told: string[] = [],
  last: LastPress = { id: "", at: 0 },
): PresetContext {
  return {
    presets: CUSTOM,
    tool: "pen",
    editing: null,
    command: (name, input) => told.push(`${name} ${JSON.stringify(input)}`),
    pickTool: (tool) => told.push(`pick ${tool}`),
    edit: (slot) => told.push(`edit ${slot}`),
    last,
    now: 1_000,
    ...over,
  };
}

Deno.test("pen presets: a press chooses the preset and picks the tool; a quick second edits it", () => {
  const told: string[] = [];
  const last: LastPress = { id: "", at: 0 };
  assert(pressPreset("preset:2", context({}, told, last)));
  assertEquals(told, ['app.pen.preset.select {"tool":"pen","slot":2}', "pick pen"]);
  // Another preset a moment later is a choice, not an edit.
  told.length = 0;
  assert(pressPreset("preset:0", context({ now: 1_200 }, told, last)));
  assertEquals(told, ['app.pen.preset.select {"tool":"pen","slot":0}', "pick pen"]);
  // The same one inside half a second edits it, once.
  told.length = 0;
  assert(pressPreset("preset:0", context({ now: 1_400 }, told, last)));
  assertEquals(told, ["edit 0"]);
  // A third press starts again as a choice.
  told.length = 0;
  assert(pressPreset("preset:0", context({ now: 1_500 }, told, last)));
  assertEquals(told, ['app.pen.preset.select {"tool":"pen","slot":0}', "pick pen"]);
  // Too slow for a double press.
  told.length = 0;
  assert(pressPreset("preset:0", context({ now: 2_100 }, told, last)));
  assertEquals(told.length, 2);
});

Deno.test("pen presets: Pressure flips the switch from the editor, and nowhere else", () => {
  const told: string[] = [];
  assert(pressPreset(PRESSURE_ROW, context({ editing: 0 }, told)));
  assertEquals(told, ['app.pen.pressure.set {"on":false}']);
  told.length = 0;
  assert(
    pressPreset(
      PRESSURE_ROW,
      context({ presets: { ...CUSTOM, pressure: false }, editing: 2 }, told),
    ),
  );
  assertEquals(told, ['app.pen.pressure.set {"on":true}']);
  // With the strip showing, the Pressure id is no preset: nothing reads it.
  told.length = 0;
  assertEquals(pressPreset(PRESSURE_ROW, context({}, told)), false);
  assertEquals(pressPreset("preset:edit", context({}, told)), false);
  assertEquals(told, []);
});

Deno.test("pen presets: in the editor a color or a thickness changes only that part; Done goes back", () => {
  const told: string[] = [];
  assert(pressPreset("color:red", context({ editing: 1 }, told)));
  assertEquals(told, ['app.pen.preset.set {"tool":"pen","slot":1,"color":"red","width":9}']);
  told.length = 0;
  assert(pressPreset("width:24", context({ editing: 1 }, told)));
  assertEquals(told, [
    'app.pen.preset.set {"tool":"pen","slot":1,"color":"#a1b2c3","width":24}',
  ]);
  told.length = 0;
  assert(pressPreset(DONE_ROW, context({ editing: 1 }, told)));
  assertEquals(told, ["edit null"]);
});

Deno.test("hostile: ids that are not rows press nothing, and the editor refuses what the palette lacks", () => {
  for (const id of ["", "pen", "preset:3", "color:red", "width:8", DONE_ROW, ...PROTOTYPE_WORDS]) {
    const told: string[] = [];
    assertEquals(pressPreset(id, context({}, told)), false, id);
    assertEquals(told, [], id);
  }
  for (
    const id of [
      "color:#ff0000",
      "color:nope",
      "width:5",
      "width:99",
      "preset:1",
      "pen",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const told: string[] = [];
    const handled = pressPreset(id, context({ editing: 0 }, told));
    assertEquals(handled, false, id);
    assertEquals(told, [], id);
  }
  // A preset that is not there (a short list from a bad source) is left alone.
  const told: string[] = [];
  const short: PenPresets = { ...CUSTOM, pen: [] };
  assert(pressPreset("color:red", context({ presets: short, editing: 1 }, told)));
  assertEquals(told, []);
});

/**
 * The rail with the Pen's flyout open, as markup.
 */
function penRail(
  options: { presets?: PenPresets; chosen?: Record<string, string>; edit?: number },
): string {
  return renderToStaticMarkup(
    <ToolRail
      slots={RAIL_SLOTS}
      active="stroke"
      chosen={options.chosen ?? {}}
      flyout={{
        slot: "stroke",
        focus: true,
        ...(options.edit === undefined ? {} : { edit: options.edit }),
      }}
      history={{ undo: 0, redo: 0 }}
      run={() => {}}
      choose={() => {}}
      openFlyout={() => {}}
      focusBoard={() => {}}
      {...(options.presets === undefined ? {} : { penPresets: options.presets })}
      penCommand={() => {}}
    />,
  );
}

Deno.test("pen presets: the open Pen flyout draws the strip with its dots, and the editor", () => {
  const flyout = penRail({ presets: CUSTOM });
  assertStringIncludes(flyout, "data-pen-strip");
  assertStringIncludes(flyout, "Preset 2: #a1b2c3, 9 wide");
  assertStringIncludes(flyout, "Press again, or press Right, to edit it");
  // The editor takes the strip's place, with the pressure in it.
  const editor = penRail({ presets: CUSTOM, edit: 1 });
  assertStringIncludes(editor, "Color of preset 2");
  assertStringIncludes(editor, "Thickness");
  assertStringIncludes(editor, "Pressure");
  assertStringIncludes(editor, "Done");
  assert(!editor.includes("data-pen-strip"));
  // No presets from the app, no dots; and a prototype word as the choice is the pen's.
  assert(!penRail({}).includes("Preset 1"));
  assertStringIncludes(penRail({ presets: CUSTOM, chosen: { stroke: "constructor" } }), "Preset 1");
});
