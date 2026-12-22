/// <reference lib="dom" />
/**
 * @module
 * The frame toolbar's plays (#179), on the two frames board (fixtures.ts, `framesBoard`): the
 * format cell names the preset and opens its menu, a choice runs one `board.frame.preset` and
 * resizes the frame; Hide contents runs one `board.frame.hide` and shows pressed, then one
 * `board.frame.show`; Fit to contents runs one `board.frame.fit` and fits Sprint to its three
 * stickies, and on the empty frame changes nothing; the keyboard opens the format menu with
 * itself inside it.
 */
import { expectEqual, expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  kindControls,
  pressOnBarOrInMore,
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The frame's bar holds the kind's controls in their order while it has room, and folds the rest into
 * More by priority at its width cap (K4): the first four are always there, and More ends it.
 */
function expectFrameBar(): void {
  const bar = toolbarControls();
  expectSameList(
    bar.slice(0, 4),
    kindControls("frame").slice(0, 4),
    "the frame's first controls",
  );
  expectEqual(bar.at(-1), "more", "More ends the bar");
}

/**
 * Selects one frame and waits for its bar.
 */
async function selectFrame(state: HarnessState, id: string): Promise<void> {
  state.select([id]);
  await waitUntil(toolbarShown, `the toolbar over ${id}`);
  await toolbarAtRest();
}

/**
 * The open menu's row named `label`.
 */
function menuRow(label: string): HTMLElement {
  const row = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((each) => (each.textContent ?? "").trim() === label);
  expectTrue(row !== undefined, `the ${label} row`);
  return row;
}

/**
 * The format menu: the cell names Custom, a press opens the presets with Custom checked, and
 * 16:9 runs one change that makes Sprint 1280 by 720 from its top left corner.
 */
export async function frameFormatMenu(): Promise<void> {
  const state = await settledHarness();
  await selectFrame(state, "frame-sprint");
  expectFrameBar();
  const cell = () => toolbarControl("frame.format.format");
  expectEqual(
    cell().getAttribute("aria-label"),
    "Format: Custom",
    "the format named",
  );
  // Open the presets, check Custom is the marked one, then pick 16:9 and count the changes.
  cell().click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "the format menu",
  );
  expectEqual(
    menuRow("Custom").getAttribute("aria-checked"),
    "true",
    "Custom checked",
  );
  const from = state.log().length;
  menuRow("16:9").click();
  await waitUntil(
    () => state.block("frame-sprint")?.preset === "ratio_16_9",
    "Sprint at 16:9",
  );
  expectSameList(runsSince(state, from), ["board.frame.preset"], "one change");
  const sprint = state.block("frame-sprint");
  expectSameList([sprint?.x, sprint?.y, sprint?.w, sprint?.h], [
    0,
    0,
    1280,
    720,
  ], "its box");
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  await waitUntil(
    () => cell().getAttribute("aria-label") === "Format: 16:9",
    "16:9 named",
  );
  await toolbarAtRest();
}

/**
 * The frame's whole bar (#98): Rename, its format, its fill, Hide contents, Clip content, Fit to
 * contents, Select contents, Lock and More, each a registered command; then the format menu left
 * open over a frame at 4:3, its preset checked, for the picture in both themes.
 */
export async function frameFormatMenuOpen(): Promise<void> {
  const state = await settledHarness();
  // Give Sprint the 4:3 preset first, so the open menu has a preset to check.
  state.remote([{
    command: "board.frame.preset",
    input: { id: "frame-sprint", preset: "ratio_4_3" },
  }]);
  await waitUntil(
    () => state.block("frame-sprint")?.preset === "ratio_4_3",
    "Sprint at 4:3",
  );
  await selectFrame(state, "frame-sprint");
  expectFrameBar();
  const cell = toolbarControl("frame.format.format");
  await waitUntil(
    () => cell.getAttribute("aria-label") === "Format: 4:3",
    "4:3 named",
  );
  cell.click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "the format menu",
  );
  expectEqual(
    menuRow("4:3").getAttribute("aria-checked"),
    "true",
    "4:3 checked",
  );
  expectEqual(
    menuRow("Custom").getAttribute("aria-checked"),
    "false",
    "Custom not checked",
  );
}

/**
 * Hide contents hides Sprint's stickies in one change and shows pressed; pressed again it shows
 * them in one change.
 */
export async function frameHideContents(): Promise<void> {
  const state = await settledHarness();
  await selectFrame(state, "frame-sprint");
  // The bar folds Hide contents into More when it is full (K4); on the bar it shows its state.
  const onBar = () => document.querySelector('[data-control="frame.content.hide"]');
  const pressed = (wanted: string) =>
    onBar() === null || onBar()?.getAttribute("aria-pressed") === wanted;
  expectTrue(pressed("false"), "shown at first");
  // Press once to hide, press again to show, and expect one change each way.
  const from = state.log().length;
  await pressOnBarOrInMore("frame.content.hide", "Hide contents");
  await waitUntil(
    () => state.block("frame-sprint")?.contentHidden === true,
    "hidden",
  );
  await waitUntil(() => pressed("true"), "pressed");
  // The toolbar learns of the hide a beat after the model has it (it reads the selection's blocks,
  // which follow the board's patches): with no motion to wait for, a press now would read the old
  // state and hide again. The scene's own view of the hide, and a few frames, are waited for.
  await waitUntil(
    () => state.concealed("sticky-one"),
    "the scene hides the frame's stickies",
  );
  await animationFrames(4);
  await pressOnBarOrInMore(
    "frame.content.hide",
    "Hide contents",
    "Show contents",
  );
  try {
    await waitUntil(
      () => state.block("frame-sprint")?.contentHidden === false,
      "shown again",
    );
  } catch (error) {
    // What the second press did, so a toggle that hid again is told from one that did nothing.
    throw new StoryCheckError(
      `${error instanceof Error ? error.message : "shown again"}; the runs since the start were ${
        JSON.stringify(runsSince(state, from))
      }`,
    );
  }
  expectSameList(
    runsSince(state, from),
    ["board.frame.hide", "board.frame.show"],
    "one change each way",
  );
  // The show fades the stickies in over 200 ms: the picture is taken once they are whole, never
  // part way, so it is the same on every run.
  await waitUntil(() => {
    const card = document.querySelector('[data-block="sticky-one"]');
    return card !== null &&
      Number.parseFloat(getComputedStyle(card).opacity) > 0.98;
  }, "the stickies are whole again");
  await toolbarAtRest();
}

/**
 * Fit to contents fits Sprint to its stickies, 40 out, in one change; on the empty frame it runs
 * and changes nothing.
 */
export async function frameFitToContents(): Promise<void> {
  const state = await settledHarness();
  await selectFrame(state, "frame-sprint");
  const from = state.log().length;
  await pressOnBarOrInMore("frame.fit.fit", "Fit to contents");
  await waitUntil(
    () => state.block("frame-sprint")?.w === 800,
    "Sprint fitted",
  );
  const sprint = state.block("frame-sprint");
  expectSameList([sprint?.x, sprint?.y, sprint?.w, sprint?.h], [
    40,
    40,
    800,
    480,
  ], "its box");
  expectSameList(runsSince(state, from), ["board.frame.fit"], "one change");
  expectSameList(
    [state.block("sticky-one")?.x, state.block("sticky-one")?.parent],
    [80, "frame-sprint"],
    "the stickies stay",
  );
  // The empty frame runs the same command and stays as it was.
  await selectFrame(state, "frame-empty");
  const before = state.block("frame-empty");
  await pressOnBarOrInMore("frame.fit.fit", "Fit to contents");
  await waitUntil(
    () => runsSince(state, from).length === 2,
    "the second press sent",
  );
  const after = state.block("frame-empty");
  expectSameList([after?.x, after?.y, after?.w, after?.h], [
    before?.x,
    before?.y,
    before?.w,
    before?.h,
  ], "the empty frame as it was");
  await toolbarAtRest();
}

/**
 * The format from the keyboard: Enter on the cell opens the menu with the keyboard inside it.
 */
export async function frameFormatByKeyboard(): Promise<void> {
  const state = await settledHarness();
  await selectFrame(state, "frame-sprint");
  const cell = toolbarControl("frame.format.format");
  cell.focus();
  // A keyboard's Enter on a button is a click with no pointer behind it.
  cell.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }),
  );
  await waitUntil(
    () => document.activeElement?.closest('[role="menu"]') !== null,
    "the keyboard in the menu",
  );
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  await waitUntil(
    () => document.activeElement === toolbarControl("frame.format.format"),
    "the keyboard back on the format",
  );
  await toolbarAtRest();
}
