/// <reference lib="dom" />
/**
 * @module
 * Play steps for blocks locked in place (#136, ADR-0078). A locked sticky shows its padlock badge
 * and, selected, no handles; a drag on it draws a marquee and moves nothing, a press on its corner
 * resizes nothing, a double click and Enter open no editor and say how to unlock it, and Delete
 * leaves it; Ctrl+Shift+L unlocks it, and then it drags. Ctrl+A leaves locked blocks out, a free
 * frame carries its locked sticky, and the sticky inside a locked frame moves while the frame
 * stays. The toolbar's Lock, the menu's Unlock and the board menu's Unlock all run the commands.
 */
import { boardToScreen, type Point, type Rect } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOpen, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  pressKey,
  rightClickOnCanvas,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import {
  runsSince,
  selectAndSeeToolbar,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
} from "./toolbarPlays.ts";

const LOCKED = "sticky-locked";
const FREE_NOTE = "note-free";
const LOCKED_FRAME = "frame-locked";
const FREE_FRAME = "frame-free";
const INSIDE = "sticky-inside";
const CARRIED = "sticky-carried";

/**
 * What the status line says when a locked block is asked to change.
 */
const HINT = "Locked. Press Ctrl+Shift+L to unlock";

/**
 * A board point on the screen now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * The middle of a block on the screen now.
 */
function middleOf(state: HarnessState, id: string): Point {
  const block = expectDefined(state.block(id), id);
  return onScreen(state, {
    x: block.x + block.w / 2,
    y: block.y + block.h / 2,
  });
}

/**
 * A block's place and size on the fake board.
 */
function placeOf(state: HarnessState, id: string): Rect {
  const block = expectDefined(state.block(id), id);
  return { x: block.x, y: block.y, w: block.w, h: block.h };
}

/**
 * Checks a block is where and as large as `place`.
 */
function expectPlaced(
  state: HarnessState,
  id: string,
  place: Rect,
  what: string,
): void {
  expectEqual(JSON.stringify(placeOf(state, id)), JSON.stringify(place), what);
}

/**
 * Whether the status line said `message` since the log held `from` entries.
 */
function said(state: HarnessState, from: number, message: string): boolean {
  return state.log().slice(from).some((entry) => entry.kind === "say" && entry.message === message);
}

/**
 * Whether the overlay draws a padlock badge for a block at its place now.
 */
function badged(state: HarnessState, id: string): boolean {
  const block = expectDefined(state.block(id), id);
  return (state.overlay()?.badges ?? []).some((badge) =>
    badge.x === block.x && badge.y === block.y
  );
}

/**
 * The menu row labeled `label` in the menu's first panel.
 */
function menuRow(label: string): HTMLElement {
  const rows = [
    ...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role="menuitem"]') ??
      []),
  ];
  const row = rows.find((element) =>
    element.querySelector(".nui-menu__text")?.textContent?.trim() === label
  );
  return expectDefined(row, `the ${label} row`);
}

/**
 * A click selects the locked sticky with no handles; a drag of 200 pixels from it and a drag from
 * its corner leave it where and as large as it was.
 */
async function lockedResistsGestures(
  state: HarnessState,
  before: Rect,
): Promise<void> {
  await clickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await animationFrames(2);
  expectSameList(
    state.selection(),
    [LOCKED],
    "the click selects the locked sticky",
  );
  expectEqual(
    state.overlay()?.handles.length,
    0,
    "no handles on a locked sticky",
  );
  // A drag from its middle, then a drag from the corner a handle would be on.
  const middle = middleOf(state, LOCKED);
  await dragOnCanvas(state.canvas, middle, {
    x: middle.x + 200,
    y: middle.y + 40,
  });
  const corner = onScreen(state, {
    x: before.x + before.w,
    y: before.y + before.h,
  });
  await dragOnCanvas(state.canvas, corner, {
    x: corner.x + 80,
    y: corner.y + 60,
  });
  expectPlaced(state, LOCKED, before, "dragged and resized, it stays put");
}

/**
 * A double click and Enter open no editor and say how to unlock the sticky; Delete leaves it,
 * saying the same.
 */
async function lockedResistsKeys(state: HarnessState): Promise<void> {
  const from = state.log().length;
  state.select([LOCKED]);
  await doubleClickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await pressKey("Enter");
  expectTrue(!editorOpen(LOCKED), "no editor on a locked sticky");
  await waitUntil(
    () => said(state, from, HINT),
    "the status line saying how to unlock it",
  );
  // Delete on the locked sticky alone.
  state.select([LOCKED]);
  await animationFrames(2);
  const deleting = state.log().length;
  await pressKey("Delete");
  await waitUntil(
    () => said(state, deleting, HINT),
    "Delete saying how to unlock it",
  );
  expectTrue(
    state.block(LOCKED) !== undefined,
    "Delete leaves a locked sticky",
  );
}

/**
 * Drag, resize and edit leave the locked sticky as it is, each saying why where it should; then
 * Ctrl+Shift+L unlocks it, and it drags.
 */
export async function lockedStaysPut(): Promise<void> {
  const state = await settledHarness();
  const before = placeOf(state, LOCKED);
  await waitUntil(
    () => badged(state, LOCKED),
    "the locked sticky's badge drawn",
  );
  await lockedResistsGestures(state, before);
  await lockedResistsKeys(state);
  // Ctrl+Shift+L unlocks it; the badge goes, and a drag moves it.
  await pressKey("L", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () => state.block(LOCKED)?.locked === false,
    "the sticky unlocked",
  );
  await waitUntil(() => !badged(state, LOCKED), "its badge gone");
  const free = middleOf(state, LOCKED);
  await dragOnCanvas(state.canvas, free, { x: free.x + 120, y: free.y + 60 });
  expectTrue(placeOf(state, LOCKED).x > before.x, "unlocked, it drags");
}

/**
 * Ctrl+A leaves locked blocks out; a free frame carries its locked sticky; the sticky inside a
 * locked frame moves while the frame stays; a drag from the locked sticky sweeps up the note.
 */
export async function lockedFrameAndSelectAll(): Promise<void> {
  const state = await settledHarness();
  await pressKey("a", { ctrlKey: true });
  expectSameList(
    [...state.selection()].sort(),
    [FREE_FRAME, FREE_NOTE, INSIDE].sort(),
    "Select all leaves out the locked blocks",
  );
  // The free frame by its name band, with the locked sticky in it.
  const frame = placeOf(state, FREE_FRAME);
  const carried = placeOf(state, CARRIED);
  const band = onScreen(state, { x: frame.x + 40, y: frame.y - 10 });
  await dragOnCanvas(state.canvas, band, { x: band.x + 50, y: band.y + 30 });
  const dx = placeOf(state, FREE_FRAME).x - frame.x;
  expectTrue(dx > 0, "the free frame moved");
  expectEqual(
    placeOf(state, CARRIED).x - carried.x,
    dx,
    "its locked sticky went with it",
  );
  // The sticky inside the locked frame drags; the frame stays.
  const lockedFrame = placeOf(state, LOCKED_FRAME);
  const inside = placeOf(state, INSIDE);
  const at = middleOf(state, INSIDE);
  await dragOnCanvas(state.canvas, at, { x: at.x + 40, y: at.y + 20 });
  expectTrue(placeOf(state, INSIDE).x > inside.x, "the sticky inside moved");
  expectPlaced(state, LOCKED_FRAME, lockedFrame, "the locked frame stayed");
  // A drag from the locked sticky draws a marquee that takes the free note beside it.
  state.select([]);
  await animationFrames(2);
  const note = placeOf(state, FREE_NOTE);
  const start = onScreen(state, { x: 200, y: 20 });
  const end = onScreen(state, {
    x: note.x + note.w + 20,
    y: note.y + note.h + 20,
  });
  await dragOnCanvas(state.canvas, start, end);
  expectSameList(
    state.selection(),
    [FREE_NOTE],
    "the marquee takes the note, not the lock",
  );
  // The note's toolbar fades in; the accessibility check after the play sees it at rest.
  await toolbarAtRest();
}

/**
 * Ctrl+Shift+L locks the free note; its menu then opens on Unlock, which unlocks it; with blocks
 * locked, the board's menu offers Unlock all, which unlocks every one.
 */
export async function lockByKeyAndMenus(): Promise<void> {
  const state = await settledHarness();
  state.select([FREE_NOTE]);
  await animationFrames(2);
  await pressKey("L", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () => state.block(FREE_NOTE)?.locked === true,
    "the note locked",
  );
  await rightClickOnCanvas(state.canvas, middleOf(state, FREE_NOTE));
  await waitUntil(menuOpen, "the locked note's menu");
  menuRow("Unlock").click();
  await waitUntil(
    () => state.block(FREE_NOTE)?.locked === false,
    "the note unlocked",
  );
  await waitUntil(() => !menuOpen(), "the menu closed");
  // The board's menu, on the empty board below everything.
  await rightClickOnCanvas(state.canvas, onScreen(state, { x: 300, y: 900 }));
  await waitUntil(menuOpen, "the board's menu");
  menuRow("Unlock all").click();
  await waitUntil(
    () => state.blocks().every((block) => !block.locked),
    "every block unlocked",
  );
}

/**
 * Whether the toolbar shows Unlock alone, with no Lock beside it.
 */
function unlockAlone(): boolean {
  const controls = toolbarControls();
  return controls.includes("unlock.unlock") && !controls.includes("lock.lock");
}

/**
 * The toolbar's Lock locks the free note as one change; the bar then shows Unlock alone, the
 * note its badge and no handles, and Backspace leaves it, saying how to unlock it. The story ends
 * with the note and the sticky locked and selected, as the screenshots show them.
 */
export async function lockFromTheToolbar(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, FREE_NOTE);
  expectTrue(
    toolbarControls().includes("lock.lock"),
    "the note's bar offers Lock",
  );
  expectTrue(!toolbarControls().includes("unlock.unlock"), "and not Unlock");
  // One press locks the note as one change.
  const from = state.log().length;
  toolbarControl("lock.lock").click();
  await waitUntil(
    () => state.block(FREE_NOTE)?.locked === true,
    "the note locked",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.lock"],
    "one change for the press",
  );
  await waitUntil(unlockAlone, "the bar showing Unlock alone");
  await waitUntil(() => badged(state, FREE_NOTE), "the note's badge drawn");
  expectEqual(
    state.overlay()?.handles.length,
    0,
    "no handles on the locked note",
  );
  // Backspace leaves it and says how to unlock it.
  const removing = state.log().length;
  await pressKey("Backspace");
  await waitUntil(
    () => said(state, removing, HINT),
    "Backspace saying how to unlock it",
  );
  expectTrue(
    state.block(FREE_NOTE) !== undefined,
    "Backspace leaves a locked note",
  );
  // Both locked blocks selected: still Unlock alone, and both badges.
  state.select([LOCKED, FREE_NOTE]);
  await animationFrames(2);
  await waitUntil(unlockAlone, "Unlock alone over both");
  expectTrue(
    badged(state, LOCKED) && badged(state, FREE_NOTE),
    "both badges drawn",
  );
}

/**
 * A locked sticky and a locked frame, each selected by a click (the frame by its name band, its
 * inside being board), read as locked (rule L2, ADR-0417): the overlay draws the muted lock line,
 * no handles, and the padlock badge.
 */
export async function lockedSelectionLooksLocked(): Promise<void> {
  const state = await settledHarness();
  const frame = placeOf(state, LOCKED_FRAME);
  const clicks = new Map<string, Point>([
    [LOCKED, middleOf(state, LOCKED)],
    [LOCKED_FRAME, onScreen(state, { x: frame.x + 40, y: frame.y - 10 })],
  ]);
  for (const [id, at] of clicks) {
    state.select([]);
    await animationFrames(2);
    await clickOnCanvas(state.canvas, at);
    await waitUntil(
      () => state.selection().includes(id),
      `${id} selected by a click`,
    );
    await waitUntil(
      () => state.overlay()?.locked === true,
      `${id}'s line drawn as locked`,
    );
    expectEqual(state.overlay()?.handles.length, 0, `${id} shows no handles`);
    await waitUntil(() => badged(state, id), `${id}'s padlock badge`);
  }
}
