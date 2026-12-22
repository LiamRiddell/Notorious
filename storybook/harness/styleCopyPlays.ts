/// <reference lib="dom" />
/**
 * @module
 * Copy style and Paste style (#127, ADR-0183), on the board of two frames with a note under them
 * bordered red, 4 wide: the note's menu offers Copy style and, before anything is copied, no Paste
 * style (a row that cannot apply is left out, ADR-0417 N2); Copy style from the menu keeps the
 * note's style; Ctrl+Alt+V with both frames selected sets the red border on both in one change,
 * and Ctrl+Z takes it back. Left with the menu open over the frames, Paste style enabled, for the
 * picture.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { expectPanelsInsideWindow, expectScrollCue } from "./menuEdgePlays.ts";
import { menuOpen, menuPanels, openMenuLabels } from "./menuPlays.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * The note the style is copied from.
 */
const NOTE = "note-red";

/**
 * The two frames it is pasted onto.
 */
const FRAMES = ["frame-sprint", "frame-empty"];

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
 * Opens the selection's menu over block `id` with a right-click and waits for it.
 */
async function menuOver(state: HarnessState, id: string): Promise<void> {
  const at = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await rightClickOnCanvas(state.canvas, at);
  await waitUntil(menuOpen, "the menu");
}

/**
 * The open menu's row named `label`.
 */
function row(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((each) => (each.textContent ?? "").includes(label));
  return expectDefined(found, `the ${label} row`);
}

/**
 * Presses Ctrl+Alt and a letter on its key, as the board's shortcuts read it.
 */
async function ctrlAlt(letter: string): Promise<void> {
  const fields = {
    key: letter.toLowerCase(),
    code: `Key${letter}`,
    ctrlKey: true,
    altKey: true,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  globalThis.dispatchEvent(new KeyboardEvent("keydown", fields));
  globalThis.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * The note's menu offers Copy style, and no Paste style until a style is copied; Copy style keeps
 * the note's style.
 */
async function copyFromTheNote(state: HarnessState): Promise<void> {
  state.select([NOTE]);
  await menuOver(state, NOTE);
  const labels = openMenuLabels();
  // A row that cannot apply is left out, never dimmed (rule N2 of ADR-0417): before a copy the menu
  // has Copy style and no Paste style.
  expectTrue(labels.includes("Copy style"), "the Copy style row");
  expectTrue(!labels.includes("Paste style"), "no Paste style row before a copy");
  row("Copy style").click();
  await waitUntil(
    () => useBoardStore.getState().styleClipboard !== null,
    "a style kept",
  );
  expectEqual(
    useBoardStore.getState().styleClipboard?.style["border"],
    "red",
    "the red border",
  );
}

/**
 * Copies the red note's style from its menu and pastes it onto both frames with Ctrl+Alt+V, in
 * one change that Ctrl+Z takes back.
 */
export async function copyAndPasteStyle(): Promise<void> {
  const state = await settledHarness();
  useBoardStore.getState().keepStyle(null);
  await withRedNote(state);
  // Copy the note's style from its menu, then select the frames to paste onto.
  await copyFromTheNote(state);
  await waitUntil(() => !menuOpen(), "the menu closed");
  state.select(FRAMES);
  await animationFrames(2);
  const from = state.log().length;
  await ctrlAlt("V");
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
  // The paste was one change, so one Ctrl+Z clears the border from both frames.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => FRAMES.every((id) => state.block(id)?.style.border === undefined),
    "Ctrl+Z takes it back",
  );
}

/**
 * With the note's style copied, the frames' menu offers Paste style enabled; left open for the
 * picture.
 */
export async function pasteStyleRowEnabled(): Promise<void> {
  const state = await settledHarness();
  useBoardStore.getState().keepStyle(null);
  await withRedNote(state);
  await ctrlAltCopy(state);
  state.select(FRAMES);
  await animationFrames(2);
  // A frame's inside is the board, so the frames' menu opens from the keyboard.
  await pressKey("F10", { shiftKey: true });
  await waitUntil(menuOpen, "the frames' menu");
  expectEqual(
    row("Paste style").getAttribute("aria-disabled"),
    null,
    "Paste style enabled",
  );
  // The menu holds 27 rows, more than it shows: it lies inside the window and says it scrolls (#1110).
  await animationFrames(2);
  expectPanelsInsideWindow("the frames' menu");
  const panel = menuPanels()[0];
  expectTrue(panel !== undefined, "the frames' menu panel");
  if (panel !== undefined) await expectScrollCue(panel, "the frames' menu");
}

/**
 * Copies the note's style with Ctrl+Alt+C.
 */
async function ctrlAltCopy(state: HarnessState): Promise<void> {
  // A press on the note selects it, as a person does before the chord.
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen(NOTE), `${NOTE} on screen`));
  await waitUntil(() => state.selection().includes(NOTE), "the note selected");
  await ctrlAlt("C");
  await waitUntil(
    () => useBoardStore.getState().styleClipboard !== null,
    "a style kept",
  );
}
