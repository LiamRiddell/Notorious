/**
 * @module
 * The frame's toolbar (#179), as the frames plugin hands it in: its sections in the reference
 * whiteboard's order (Rename and its format, its fill, Hide contents, Clip content, Fit to
 * contents, Select contents, Lock and Unlock); the format naming the preset, Mixed over two, each
 * choice one
 * `board.frame.preset` for every frame; Hide contents running hide, or show once every frame is
 * hidden; Fit to contents one `board.frame.fit` naming every frame; no Switch type. How the page
 * composes, dims and folds a section is the app's, tested there (`menuControls.test.tsx`).
 * Hostile: no frames, prototype words as ids, a preset no build lists.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { FRAME_PRESETS, NO_STYLE } from "@notorious/model/blocks";
import {
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import {
  CONTENT_SECTION,
  FIT_SECTION,
  FORMAT_SECTION,
  PRESENT_SECTION,
  presetState,
} from "../src/frameToolbar.ts";
import { FRAME_VIEW } from "../src/frameView.ts";

/**
 * A frame with its defaults filled in.
 */
function frame(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 720,
    h: 460,
    title: "Frame 1",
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
 * The one control of `section`.
 */
function controlOf(section: ToolbarSection): ToolbarControl {
  const [control] = section.controls;
  assert(control !== undefined, section.id);
  return control;
}

/**
 * A selection of `blocks`.
 */
function selected(...blocks: SceneBlock[]): SelectionView {
  return { blocks };
}

Deno.test("frame toolbar: Rename and its format, fill, Hide, Clip, Fit, Select contents, then Lock", () => {
  const ids = FRAME_VIEW.toolbar.map((section) => section.id);
  assertEquals(ids.filter((id) => !id.startsWith("style.")), [
    "frame.format",
    "frame.content",
    "frame.clip",
    "frame.fit",
    "frame.select",
    "name",
    "layout.align",
    "frame.present",
    "lock",
    "unlock",
  ]);
  // Its fill and border come from its style declaration (#199, #216).
  assert(ids.some((id) => id.startsWith("style.fill")), "a fill");
  assert(ids.some((id) => id.startsWith("style.border")), "a border");
  // A frame changes into no other kind.
  assertEquals(ids.includes("switch-type"), false);
  const rename = FRAME_VIEW.toolbar.find((section) => section.id === "name");
  assertEquals(rename?.controls[0]?.shortcut, "Enter");
});

Deno.test("frame toolbar: the format names the preset, Mixed over two, one change per choice", () => {
  // The menu's state: the preset every selected frame shares, or Mixed.
  const format = controlOf(FORMAT_SECTION);
  assertEquals(format.kind, "menu");
  assertEquals(format.state(selected(frame("f"))), "custom", "a frame storing no preset is custom");
  assertEquals(format.state(selected(frame("f", { preset: "a4" }), frame("g"))), "mixed");
  assertEquals(
    format.state(selected(frame("f", { preset: "a4" }), frame("g", { preset: "a4" }))),
    "a4",
  );
  assertEquals(presetState(selected()), undefined);
  // Its choices: every preset in the reference whiteboard's order, each one change naming every
  // frame.
  assert("choices" in format.action);
  const choices = format.action.choices;
  assertEquals(choices.map((choice) => choice.label), [
    "Custom",
    "A4",
    "Letter",
    "16:9",
    "4:3",
    "1:1",
    "Mobile",
    "Tablet",
    "Desktop",
  ]);
  assertEquals(choices.map((choice) => choice.id), [...FRAME_PRESETS]);
  const a4 = choices.find((choice) => choice.id === "a4");
  assertEquals(a4?.command, "board.frame.preset");
  assertEquals(a4?.inputs(selected(frame("f"), frame("g"))), [
    { id: "f", preset: "a4" },
    { id: "g", preset: "a4" },
  ]);
});

Deno.test("frame toolbar: Hide contents hides, and shows once every frame is hidden", () => {
  const hide = controlOf(CONTENT_SECTION);
  assertEquals(hide.kind, "toggle");
  assert("command" in hide.action && hide.action.whenOn !== undefined);
  const both = selected(frame("f"), frame("g"));
  assertEquals(hide.state(both), false);
  assertEquals(hide.state(selected(frame("f", { contentHidden: true }), frame("g"))), "mixed");
  const hidden = selected(frame("f", { contentHidden: true }), frame("g", { contentHidden: true }));
  assertEquals(hide.state(hidden), true);
  assertEquals(hide.action.command, "board.frame.hide");
  assertEquals(hide.action.inputs(both), [{ ids: ["f", "g"] }]);
  assertEquals(hide.action.whenOn.command, "board.frame.show");
  assertEquals(hide.action.whenOn.inputs(hidden), [{ ids: ["f", "g"] }]);
  assertEquals(hide.state(selected()), undefined);
  assertEquals(hide.action.inputs(selected()), []);
});

Deno.test("frame toolbar: Fit to contents runs one board.frame.fit for every frame", () => {
  const fit = controlOf(FIT_SECTION);
  assert("command" in fit.action);
  assertEquals(fit.action.command, "board.frame.fit");
  assertEquals(fit.action.inputs(selected(frame("f"), frame("__proto__"))), [{
    ids: ["f", "__proto__"],
  }]);
  assertEquals(fit.shortcut, undefined);
  assertEquals(fit.action.inputs(selected()), []);
});

Deno.test("frame toolbar: Present from here runs app.view.present at the one selected frame (#1893)", () => {
  const present = controlOf(PRESENT_SECTION);
  assertEquals(present.kind, "button");
  assert("command" in present.action);
  assertEquals(present.action.command, "app.view.present");
  assertEquals(present.action.inputs(selected(frame("f"))), [{ frame: "f" }]);
  // It sits in Align's slot, which shows for two or more blocks, so the two never share a bar.
  assertEquals(PRESENT_SECTION.order, SECTION_ORDER.layout);
  assert(PRESENT_SECTION.shows?.(selected(frame("f"))) === true);
  assertEquals(PRESENT_SECTION.shows?.(selected(frame("f"), frame("g"))), false);
  assertEquals(PRESENT_SECTION.shows?.(selected()), false);
  // Two frames or none name no frame, so nothing runs.
  assertEquals(present.action.inputs(selected(frame("f"), frame("g"))), []);
  assertEquals(present.action.inputs(selected()), []);
});

Deno.test("hostile: Present from here takes a prototype word as a frame id, and the Format menu offers no Slide", async () => {
  await expectPrototypeUntouched(() => {
    const present = controlOf(PRESENT_SECTION);
    assert("command" in present.action);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(present.action.inputs(selected(frame(word))), [{ frame: word }], word);
    }
  });
  // Slide is the 16:9 preset at a size, never a preset of its own.
  const format = controlOf(FORMAT_SECTION);
  assert("choices" in format.action);
  assertEquals(format.action.choices.some((choice) => choice.id === "slide"), false);
});

Deno.test("hostile: prototype words as ids are ordinary ids, and 10,000 frames are one input", async () => {
  await expectPrototypeUntouched(() => {
    const format = controlOf(FORMAT_SECTION);
    assert("choices" in format.action);
    const [custom] = format.action.choices;
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(custom?.inputs(selected(frame(word))), [{ id: word, preset: "custom" }], word);
    }
  });
  // Ten thousand frames are named in one input.
  const many = Array.from({ length: 10_000 }, (_, at) => frame(`f${at}`));
  assertEquals(controlOf(CONTENT_SECTION).state(selected(...many)), false);
});
