/// <reference lib="dom" />
/**
 * @module
 * Play steps for framing the selection (#74): three stickies selected, Create frame picked from
 * the right-click menu (or F pressed), and the board holding one new frame 40 units around them
 * with the three inside it, selected with its name open; typing names it.
 */
import { FRAME } from "@notorious/model/blocks";
import { expectDefined, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen } from "./menuPlays.ts";

/**
 * The three plain stickies of the colored fixture, a row of 220 by 200 at x 0, 260 and 520.
 */
const STICKIES = Object.freeze(["sticky-a", "sticky-b", "sticky-c"]);

/**
 * The frame the board holds now that it did not hold in `before`.
 */
function newFrame(state: HarnessState, before: ReadonlySet<string>) {
  return state.blocks().find((block) => block.kind === FRAME.kind && !before.has(block.id));
}

/**
 * Selects the three stickies, frames them by the menu or by F, and checks the frame: 40 units out,
 * the three inside it, selected, its name open; types `name` and checks the frame takes it.
 */
async function framesTheStickies(
  by: "menu" | "key",
  name: string,
): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  state.select(STICKIES);
  await animationFrames(2);
  if (by === "menu") {
    const middle = expectDefined(
      state.blockOnScreen("sticky-b"),
      "sticky-b on screen",
    );
    await rightClickOnCanvas(state.canvas, middle);
    await waitUntil(menuOpen, "the selection's menu");
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((item) =>
        item.querySelector(".nui-menu__text")?.textContent?.trim() ===
          "Create frame"
      );
    expectDefined(row, "the Create frame row").click();
  } else await pressKey("f");
  await waitUntil(() => newFrame(state, before) !== undefined, "the new frame");
  const frame = expectDefined(newFrame(state, before), "the new frame");
  expectSameList(
    [frame.x, frame.y, frame.w, frame.h],
    [-40, 480, 820, 280],
    "the frame's box",
  );
  expectSameList(
    STICKIES.map((id) => state.block(id)?.parent ?? null),
    [frame.id, frame.id, frame.id],
    "the stickies' frame",
  );
  expectSameList(state.selection(), [frame.id], "the new frame selected");
  // Its name is open with all of it selected, so typing replaces "Frame N".
  const view = await editorOf(frame.id, "title");
  const { from, to } = view.state.selection.main;
  expectSameList(
    [from, to],
    [0, view.state.doc.length],
    "the whole name selected",
  );
  typeText(view, name);
  await pressOn(view, "Enter");
  await state.settled();
  expectSameList([state.block(frame.id)?.title], [name], "the frame's name");
  // The menu leaves with its exit motion, so it is waited for.
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * Create frame in the right-click menu frames the three stickies; typing names it "Sprint 1".
 */
export async function createFrameFromTheMenu(): Promise<void> {
  await framesTheStickies("menu", "Sprint 1");
}

/**
 * F with the three stickies selected frames them the same way.
 */
export async function createFrameWithF(): Promise<void> {
  await framesTheStickies("key", "Sprint 2");
}
