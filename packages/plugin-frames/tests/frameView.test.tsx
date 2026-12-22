/**
 * @module
 * The frame's view as the frames plugin hands it in (#1544, ADR-0387): its add tool (F with nothing
 * selected, sixth on the rail, the kit's Frame flyout of every preset as a tile, Custom first, in
 * the reference whiteboard's order, a preset placing its size), its card 24 units up for its name
 * band, its name edited whole from every way in at one size on screen, its menu rows naming the
 * frames selected now and followed as the selection changes (#31), and its name band lifting the
 * kit's width cap. The rows run commands the core's registry knows once the plugin's commands join
 * it. Hostile: names that are no preset, prototype words, look-alike letters.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { FRAME, FRAME_PRESETS, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { FRAMES_COMMANDS } from "../commands.ts";
import { FRAME_NAME_BAND, FRAME_NAME_LABEL } from "../src/frameDrawing.ts";
import { FRAME_CHOICES, framePresetFor } from "../src/frameToolChoices.ts";
import { FRAME_VIEW, frameMenuRows } from "../src/frameView.ts";

/**
 * A frame with its defaults filled in.
 */
function frame(id: string): SceneBlock {
  return {
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 720,
    h: 460,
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

Deno.test("frame view: F with nothing selected, sixth on the rail, the kit's Frame flyout", () => {
  assertEquals(FRAME_VIEW.kind, "frame");
  assert(FRAME_VIEW.definition === FRAME, "the core's definition, not a copy");
  const tool = FRAME_VIEW.tool;
  assert(tool !== null);
  // Its key frames a selection instead when there is one (#74), so it picks the tool only with
  // nothing selected.
  assertEquals([tool.key, tool.keyWhen, tool.railPlace, tool.icon, tool.label], [
    "F",
    "canvas",
    6,
    "frame",
    "Frame",
  ]);
  assertEquals(tool.kitFlyout, "frame", "the kit's rail draws the Frame flyout");
  assert(tool.variants === FRAME_CHOICES && tool.addPreset === framePresetFor);
  assertEquals([FRAME_VIEW.card.offsetTop, FRAME_VIEW.card.measuresHeight], [-24, false]);
  assertEquals(FRAME_VIEW.opens, null);
  assertEquals(FRAME_VIEW.makes, []);
  assert(Object.isFrozen(FRAME_VIEW));
});

Deno.test("frame view: the flyout holds every preset as a tile, Custom first, in the reference whiteboard's order", () => {
  assertEquals(FRAME_CHOICES.map((choice) => [choice.id, choice.label, choice.icon]), [
    ["custom", "Custom", "glyph:frame-custom"],
    ["a4", "A4", "glyph:frame-a4"],
    ["letter", "Letter", "glyph:frame-letter"],
    ["ratio_16_9", "16:9", "glyph:frame-16-9"],
    ["ratio_4_3", "4:3", "glyph:frame-4-3"],
    ["ratio_1_1", "1:1", "glyph:frame-1-1"],
    ["mobile", "Mobile", "glyph:frame-mobile"],
    ["tablet", "Tablet", "glyph:frame-tablet"],
    ["desktop", "Desktop", "glyph:frame-desktop"],
    ["slide", "Slide", "glyph:frame-16-9"],
  ]);
  assert(FRAME_CHOICES.every((choice) => choice.tile === true));
  // The reference whiteboard's Diagram, Engage and Prototype are not offered; Slide is the one tile
  // that is no preset.
  for (const missing of ["slides", "diagram", "engage", "prototype"]) {
    assertEquals(FRAME_CHOICES.some((choice) => choice.id === missing), false, missing);
  }
  // Every preset's size, from the one table; Custom places the frame's own size.
  for (const preset of FRAME_PRESETS) {
    const placed = framePresetFor(preset);
    if (preset === "custom") assertEquals(placed, undefined);
    else assertEquals(placed?.preset, preset);
  }
  assertEquals(framePresetFor("desktop")?.size, { w: 1440, h: 1024 });
  // Slide places the 16:9 preset at 1920 by 1080, so it is no kind and stores no new field.
  assertEquals(framePresetFor("slide"), { preset: "ratio_16_9", size: { w: 1920, h: 1080 } });
  assertEquals(framePresetFor(undefined), undefined);
});

Deno.test("frame view: Enter selects its name whole, a double click puts the caret where pressed", () => {
  const editing = FRAME_VIEW.editing;
  assert(editing !== null);
  assertEquals(editing.fields, ["title"]);
  assertEquals(editing.onEnter, { field: "title", entry: "select-all" });
  // A double click on the name lands the caret at the point, as in the reference whiteboard
  // (ADR-0417 T2).
  assertEquals(editing.onPointer({ x: 1, y: 2 }), {
    field: "title",
    entry: "pointer",
    caret: { x: 1, y: 2 },
  });
  const row = FRAME_VIEW.definition.interaction;
  assertEquals(row.typing, "none", "typing with a frame selected opens nothing");
  assertEquals([row.onCreate, row.dots], ["edit", "selected"]);
  assertEquals(editing.textSize(frame("f")), null, "its name is drawn at one size on screen");
});

Deno.test("frame view: its four kind rows name the frames selected now, and follow a new selection (#31, #1893)", () => {
  const rows = frameMenuRows(["f1", "f2"]);
  assertEquals(rows.map((row) => [row.id, row.label, row.kbd]), [
    ["edit", "Rename", "F2"],
    ["zoom-to-frame", "Zoom to frame", "Shift 2"],
    ["export-frame", "Export frame as image", undefined],
    ["copy-frame-link", "Copy link to frame", undefined],
  ]);
  assertEquals(rows.find((row) => row.id === "export-frame")?.does, {
    command: "app.export.open",
    input: { format: "png", blocks: ["f1", "f2"] },
  });
  assertEquals(rows.find((row) => row.id === "copy-frame-link")?.does, {
    command: "app.selection.copy_link",
    input: { ids: ["f1", "f2"] },
  });
  assertEquals(rows.find((row) => row.id === "zoom-to-frame")?.does, {
    command: "app.view.fit_selection",
    input: {},
  });
  // Ctrl+Backspace is Clear content, so no row of the menu removes a frame and keeps its contents.
  assertEquals(
    rows.some((row) => "command" in row.does && row.does.command.includes("unwrap")),
    false,
  );
  // Each row runs a command the registry knows once the plugin's commands join it.
  const registry = createRegistry([FRAMES_COMMANDS]);
  for (const row of rows) {
    if ("command" in row.does) {
      assert(registry.get(row.does.command) !== undefined, row.does.command);
    }
  }
  let selected = ["f1"];
  const instance = FRAME_VIEW.mount({
    kind: "frame",
    blocks: () => selected.map(frame),
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
  });
  const link = () => instance.menuRows().find((row) => row.id === "copy-frame-link")?.does;
  assertEquals(link(), { command: "app.selection.copy_link", input: { ids: ["f1"] } });
  selected = ["f1", "f3"];
  instance.changed();
  assertEquals(link(), { command: "app.selection.copy_link", input: { ids: ["f1", "f3"] } });
  instance.unmount();
});

Deno.test("frame view: its name is the block header, edited in the header's pill", () => {
  // The frame declares its header once, and its name label and band are the header's.
  assertEquals(FRAME.interaction.header, { icon: "frame" });
  assertEquals(FRAME_NAME_LABEL.icon, "frame");
  assertEquals([FRAME_NAME_LABEL.band, FRAME_NAME_BAND.above, FRAME_NAME_BAND.edge], [40, 40, 6]);
  assertEquals(FRAME_VIEW.editing?.fields, ["title"]);
});

Deno.test("hostile: a choice that is no preset places a Custom frame", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "A4", "а4", "16:9", "slides"]) {
      assertEquals(framePresetFor(name), undefined, JSON.stringify(name));
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(frameMenuRows([word]).find((row) => row.id === "export-frame")?.does, {
        command: "app.export.open",
        input: { format: "png", blocks: [word] },
      });
    }
  });
});
