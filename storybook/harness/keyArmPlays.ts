/// <reference lib="dom" />
/**
 * @module
 * Arming a tool by its key (#1859, design 4.3.2): a letter arms its tool and opens no flyout, which
 * only a press on the slot (or Right on a focused slot) does; Escape disarms to Select, the ghost
 * going with it (after closing a flyout a press on the slot opened); and undo works while a tool is
 * held armed by its lock.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { keyOnFocus, openFlyout, railButton, railReady } from "./railPlays.ts";

/**
 * Every tool's letter, the reference whiteboard's: Select, Sticky, Text, Shapes, Rectangle, Oval, Line, Pen, Comment and
 * Frame.
 */
const LETTERS: readonly string[] = ["v", "n", "t", "s", "r", "o", "l", "p", "c", "f"];

/**
 * Each tool's letter arms its tool and leaves no flyout in the page.
 */
export async function lettersOpenNoFlyout(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const opened: string[] = [];
  for (const letter of LETTERS) {
    await keyOnFocus(letter);
    if (openFlyout() !== null) opened.push(letter);
    // Back to Select, with whatever the key opened closed, before the next letter.
    await keyOnFocus("Escape");
    await keyOnFocus("Escape");
    expectEqual(state.tool(), "select", `Select after ${letter} and two Escapes`);
  }
  expectEqual(opened.join(" "), "", "the letters that opened a flyout");
}

/**
 * Whether the board draws a ghost of what the armed tool would place.
 */
function ghostShows(state: Awaited<ReturnType<typeof settledHarness>>): boolean {
  const ghost = state.overlay()?.ghost;
  return ghost !== undefined && ghost !== null;
}

/**
 * Escape disarms the frame tool: armed by its key (nothing open) one Escape returns to Select with
 * no ghost; armed by a press on its slot the first Escape closes the flyout and leaves the keyboard
 * on the slot, the second gives the keyboard to the board (the rail's own keys, fiveStars 09) and
 * the third disarms to Select, the ghost going with it.
 */
export async function escapeDisarmsTheFrame(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  await keyOnFocus("f");
  expectEqual(state.tool(), "frame", "F arms the frame tool");
  await keyOnFocus("Escape");
  await waitUntil(() => state.tool() === "select", "Select after one Escape from F");
  expectTrue(!ghostShows(state), "no ghost after Select");
  railButton("frame").click();
  await waitUntil(() => openFlyout() !== null, "the Frame flyout from a press on its slot");
  expectEqual(state.tool(), "frame", "the frame tool armed");
  await keyOnFocus("Escape");
  await waitUntil(() => openFlyout() === null, "the flyout closed by the first Escape");
  expectEqual(state.tool(), "frame", "the tool kept after the first Escape");
  await keyOnFocus("Escape");
  await keyOnFocus("Escape");
  await waitUntil(() => state.tool() === "select", "Select after the keyboard reached the board");
  expectTrue(!ghostShows(state), "no ghost after the last Escape");
}

/**
 * A frame placed with the tool held armed by its lock is taken back by Ctrl+Z, and the tool stays
 * armed.
 */
export async function undoWhileTheToolIsLocked(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const before = state.blocks().length;
  // As a double click on the slot: two presses, then the browser's double click.
  const slot = railButton("frame");
  slot.click();
  await animationFrames(1);
  slot.click();
  await animationFrames(1);
  slot.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
  await waitUntil(() => useBoardStore.getState().toolLocked, "the frame tool locked");
  await clickOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  await waitUntil(() => state.blocks().length === before + 1, "the frame placed");
  await animationFrames(3);
  // A new frame opens its name for editing, where Ctrl+Z is the field's: Escape ends that edit, the
  // lock staying.
  if (state.edit().phase === "editing") {
    await keyOnFocus("Escape");
    await waitUntil(() => state.edit().phase === "idle", "the name edit ended");
  }
  const phase = state.edit().phase;
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === before,
    `the frame taken back by Ctrl+Z (edit ${phase}, tool ${useBoardStore.getState().tool}, ghost ${
      ghostShows(state)
    }, blocks ${state.blocks().length} of ${before + 1})`,
  );
  expectEqual(useBoardStore.getState().tool, "frame", "the locked tool stays armed");
}
