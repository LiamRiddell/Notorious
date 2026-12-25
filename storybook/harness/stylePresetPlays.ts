/// <reference lib="dom" />
/**
 * @module
 * Style presets (#223, ADR-0233), on the board of two frames with a note under them bordered red,
 * 4 wide: the note's menu offers Save style as preset and, before any preset is saved, Apply
 * preset dimmed; Save style as preset asks for a name, offering "Style 1", and keeps the note's
 * style in the harness vault; the frames' Apply preset lists it, and picking it sets the red border
 * on both in one change, which Ctrl+Z takes back. Left with the dialog, or the frames' Apply preset
 * submenu, open for the picture.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { harnessStylePresets, seedStylePresets } from "./fakePresets.ts";
import { animationFrames, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, menuPanels, openMenuLabels } from "./menuPlays.ts";
import { expectCoversWindow } from "./scrimBoxPlays.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * The note the style is saved from.
 */
const NOTE = "note-red";

/**
 * The two frames the preset is applied to.
 */
const FRAMES = ["frame-sprint", "frame-empty"];

/**
 * A preset the harness vault starts with, so the submenu has two rows.
 */
const CALM = Object.freeze({
  id: "preset-calm",
  name: "Calm",
  kind: "shape",
  style: Object.freeze({ fill: "light_green" }),
});

/**
 * Adds the red-bordered note under the frames and waits for it.
 */
async function withRedNote(state: HarnessState): Promise<void> {
  state.remote([{
    command: "board.block.add",
    input: {
      block: {
        id: NOTE,
        kind: "note",
        x: 0,
        y: 640,
        w: 320,
        h: 140,
        title: "Ready",
        style: { border: "red", borderWidth: 4 },
      },
    },
  }]);
  await waitUntil(
    () => state.block(NOTE)?.style.border === "red",
    "the red note",
  );
}

/**
 * The row labeled `label` in menu panel `panel` (0 the menu, 1 a submenu open from it).
 */
function menuRowIn(label: string, panel: number): HTMLElement {
  const rows = [
    ...(menuPanels()[panel]?.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]',
    ) ?? []),
  ];
  const row = rows.find((element) =>
    element.querySelector(".nui-menu__text")?.textContent?.trim() === label
  );
  return expectDefined(row, `the ${label} row`);
}

/**
 * The name field of the open Save style as preset dialog.
 */
function nameField(): HTMLInputElement | undefined {
  return document.querySelector<HTMLInputElement>("#preset-name") ?? undefined;
}

/**
 * Submits the open dialog's form, as Enter in its field does.
 */
function submitName(): void {
  expectDefined(nameField()?.form ?? undefined, "the dialog's form")
    .requestSubmit();
}

/**
 * Opens the note's menu: no Apply preset before any preset (a row that cannot apply is left out,
 * rule N2), then Save style as preset, whose dialog offers "Style 1".
 */
async function openTheDialog(state: HarnessState): Promise<void> {
  state.select([NOTE]);
  const at = expectDefined(state.blockOnScreen(NOTE), "the note on screen");
  await rightClickOnCanvas(state.canvas, at);
  await waitUntil(menuOpen, "the note's menu");
  expectTrue(!openMenuLabels().includes("Apply preset"), "no Apply preset before any preset");
  menuRowIn("Save style as preset", 0).click();
  await waitUntil(() => nameField() !== undefined, "the name dialog");
  expectEqual(nameField()?.value, "Style 1", "the name offered");
}

/**
 * Saves the note's style as "Alert" from its menu, then applies it to both frames from theirs,
 * as one change that Ctrl+Z takes back.
 */
export async function saveAndApplyPreset(): Promise<void> {
  const state = await settledHarness();
  seedStylePresets();
  useBoardStore.getState().setPresetNaming(null);
  await withRedNote(state);
  await openTheDialog(state);
  typeInto(expectDefined(nameField(), "the name field"), "Alert");
  await animationFrames(2);
  submitName();
  await waitUntil(() => harnessStylePresets().length === 1, "the preset saved");
  await waitUntil(() => nameField() === undefined, "the dialog closed");
  const saved = expectDefined(harnessStylePresets()[0], "the saved preset");
  expectSameList(
    [saved.name, saved.kind, saved.style.border ?? ""],
    ["Alert", "note", "red"],
    "kept",
  );
  state.select(FRAMES);
  await animationFrames(2);
  // A frame's inside is the board, so the frames' menu opens from the keyboard.
  await pressKey("F10", { shiftKey: true });
  await waitUntil(menuOpen, "the frames' menu");
  menuRowIn("Apply preset", 0).click();
  await waitUntil(() => menuPanels().length === 2, "the Apply preset submenu");
  const from = state.log().length;
  menuRowIn("Alert", 1).click();
  await waitUntil(
    () => FRAMES.every((id) => state.block(id)?.style.border === "red"),
    "both frames bordered red",
  );
  expectSameList(runsSince(state, from), ["board.style.paste"], "one change");
  expectEqual(
    state.block(FRAMES[0] ?? "")?.style.borderWidth,
    4,
    "its width too",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => FRAMES.every((id) => state.block(id)?.style.border === undefined),
    "Ctrl+Z takes it back",
  );
}

/**
 * Save style as preset's dialog over the note, with "Style 2" offered after "Style 1" is taken;
 * left open for the picture. The box it dims is checked here because the shipped app holds the
 * row back (ADR-0421), so no scenario can open it (#4176).
 */
export async function presetDialogOpen(): Promise<void> {
  const state = await settledHarness();
  seedStylePresets([{ ...CALM, id: "preset-one", name: "Style 1" }]);
  useBoardStore.getState().setPresetNaming(null);
  await withRedNote(state);
  state.select([NOTE]);
  await animationFrames(2);
  state.run("app.selection.save_style_preset", {});
  await waitUntil(() => nameField() !== undefined, "the name dialog");
  expectEqual(nameField()?.value, "Style 2", "the next free name");
  expectCoversWindow("the preset's name dialog");
  // A name another preset reads as is refused in the dialog, and nothing is saved.
  typeInto(expectDefined(nameField(), "the name field"), "STYLE 1");
  await animationFrames(2);
  submitName();
  await waitUntil(
    () =>
      (document.querySelector("[role='dialog']")?.textContent ?? "").includes(
        "exists",
      ),
    "the name refused",
  );
  expectEqual(harnessStylePresets().length, 1, "nothing saved");
}

/**
 * The frames' Apply preset submenu with two presets by name; left open for the picture.
 */
export async function applyPresetMenu(): Promise<void> {
  const state = await settledHarness();
  seedStylePresets([CALM, {
    ...CALM,
    id: "preset-alert",
    name: "Alert",
    kind: "note",
  }]);
  useBoardStore.getState().setPresetNaming(null);
  state.select(FRAMES);
  await animationFrames(2);
  // Shift+F10 opens the frames' context menu from the keyboard.
  await pressKey("F10", { shiftKey: true });
  await waitUntil(menuOpen, "the frames' menu");
  expectTrue(
    menuRowIn("Save style as preset", 0).getAttribute("aria-disabled") !==
      "true",
    "on",
  );
  menuRowIn("Apply preset", 0).click();
  await waitUntil(() => menuPanels().length === 2, "the Apply preset submenu");
  const names = [
    ...(menuPanels()[1]?.querySelectorAll(".nui-menu__text") ?? []),
  ]
    .map((text) => (text.textContent ?? "").trim());
  expectSameList(names, ["Alert", "Calm"], "the presets by name");
}
