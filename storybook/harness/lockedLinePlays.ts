/// <reference lib="dom" />
/**
 * @module
 * Play steps for a connector locked in place (#1099, ADR-0300). The locked line from Plan to Book
 * shows a padlock at its middle; selected, it is marked but has no end handles, so a drag from its
 * arrow end moves nothing; Delete leaves it and says how to unlock it; its right-click menu offers
 * Unlock alone; Ctrl+Shift+L unlocks it, and then Delete removes it and Ctrl+Z brings it back. The
 * free lines on the board have no padlock and take every change.
 */
import type { Camera, Point } from "@notorious/canvas";
import type { HarnessState } from "./harnessState.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  dragOnCanvas,
  pressKey,
  rightClickOnCanvas,
} from "./gestures.ts";
import { menuOpen, openMenuLabels, openMenuLiveLabels } from "./menuPlays.ts";
import { runsSince } from "./toolbarPlays.ts";

const LOCKED = "line-auto";
const FREE = "line-sides";

/**
 * What the status line says when a locked line is asked to change.
 */
const HINT = "Locked. Press Ctrl+Shift+L to unlock";

/**
 * A board point on the canvas, in canvas pixels.
 */
function onScreen(camera: Camera, point: Point): Point {
  return {
    x: (point.x - camera.x) * camera.zoom,
    y: (point.y - camera.y) * camera.zoom,
  };
}

/**
 * The middle of a line's drawn path on the canvas, where a click takes it.
 */
function middleOf(state: HarnessState, id: string): Point {
  const path = expectDefined(
    state.connectorPaths().get(id),
    `the path of ${id}`,
  );
  return onScreen(state.camera(), {
    x: (path.start.x + path.lineEnd.x) / 2,
    y: (path.start.y + path.lineEnd.y) / 2,
  });
}

/**
 * The line `id` as the board has it.
 */
function lineOf(state: HarnessState, id: string) {
  return expectDefined(state.connectors().find((each) => each.id === id), id);
}

/**
 * Whether the status line said `message` since the log held `from` entries.
 */
function said(state: HarnessState, from: number, message: string): boolean {
  return state.log().slice(from).some((entry) => entry.kind === "say" && entry.message === message);
}

/**
 * The locked line carries a padlock at its middle and the free lines carry none; selected, it is
 * marked with no end handles.
 */
export async function lockedLineShowsItsPadlock(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => state.connectorPaths().has(LOCKED),
    "the locked line drawn",
  );
  // One padlock, hung from a point on the locked line.
  const badges = state.overlay()?.badges ?? [];
  expectEqual(badges.length, 1, "one padlock, on the one locked line");
  const path = expectDefined(
    state.connectorPaths().get(LOCKED),
    "the locked line's path",
  );
  const badge = expectDefined(badges[0], "the padlock");
  expectEqual(badge.w, 0, "the padlock hangs from a point");
  const bounds = path.bounds;
  expectTrue(
    badge.x >= bounds.x - 1 && badge.x <= bounds.x + bounds.w + 1 &&
      badge.y >= bounds.y - 1 && badge.y <= bounds.y + bounds.h + 1,
    "the padlock on the line",
  );
  expectEqual(
    lineOf(state, FREE).locked,
    undefined,
    "the free line is not locked",
  );
  // Selected, the line is marked but offers no handles.
  await clickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await waitUntil(
    () => state.connectorSelection().includes(LOCKED),
    "the line selected",
  );
  await waitUntil(
    () => (state.overlay()?.connectors?.selected.length ?? 0) === 1,
    "the overlay to mark the line",
  );
  expectEqual(
    state.overlay()?.connectors?.locked?.length,
    1,
    "the overlay told which marked line is locked",
  );
  expectEqual(
    state.overlay()?.connectors?.bends?.length ?? 0,
    0,
    "no bend handles",
  );
}

/**
 * A drag from the locked line's arrow end moves nothing; Delete leaves it and says how to unlock
 * it; a free line is dragged and deleted as before.
 */
export async function lockedLineStaysPut(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await waitUntil(
    () => state.connectorSelection().includes(LOCKED),
    "the line selected",
  );
  const before = JSON.stringify(lineOf(state, LOCKED));
  const runs = state.log().length;
  const path = expectDefined(
    state.connectorPaths().get(LOCKED),
    "the line's path",
  );
  const tip = onScreen(state.camera(), path.end);
  const away = onScreen(state.camera(), {
    x: path.end.x + 40,
    y: path.end.y + 500,
  });
  await dragOnCanvas(state.canvas, tip, away, { steps: 10 });
  await animationFrames(3);
  expectEqual(
    JSON.stringify(lineOf(state, LOCKED)),
    before,
    "the drag moved no end",
  );
  // The tip sits on Book's edge, so the press takes Book, which stays free to move; no command
  // touches the line.
  expectTrue(
    !runsSince(state, runs).some((run) => run.includes("board.connector")),
    "the drag ran no connector command",
  );
  // Delete leaves it and says how to unlock it.
  await clickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await pressKey("Delete");
  await animationFrames(3);
  expectTrue(
    state.connectors().some((each) => each.id === LOCKED),
    "Delete left the locked line",
  );
  expectTrue(said(state, runs, HINT), "the status line said how to unlock it");
}

/**
 * The locked line's right-click menu offers Unlock and the rows that only read it, the rest dimmed;
 * Ctrl+Shift+L unlocks it as one change, Delete then removes it and one Ctrl+Z brings it back.
 */
export async function unlockALine(): Promise<void> {
  const state = await settledHarness();
  // The menu of a locked line lets nothing change it but Unlock: the other rows are drawn dimmed with
  // their reason, never hidden.
  await rightClickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await waitUntil(menuOpen, "the line's menu");
  // Unlock, and the two rows that only read the line, Add comment and Copy style (the menu's list of
  // rows a lock leaves alone); every row that would change it is dimmed.
  expectSameList(
    openMenuLiveLabels(),
    ["Add comment", "Copy style", "Unlock"],
    "a locked line's menu offers",
  );
  expectTrue(
    openMenuLabels().length > 1 && openMenuLabels().includes("Delete"),
    "the rows that cannot apply are dimmed, not hidden",
  );
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  // The key unlocks it, and the padlock goes.
  await clickOnCanvas(state.canvas, middleOf(state, LOCKED));
  await waitUntil(
    () => state.connectorSelection().includes(LOCKED),
    "the line selected",
  );
  await pressKey("L", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () => lineOf(state, LOCKED).locked !== true,
    "the line unlocked",
  );
  await waitUntil(
    () => (state.overlay()?.badges ?? []).length === 0,
    "the padlock gone",
  );
  await pressKey("Delete");
  await waitUntil(
    () => !state.connectors().some((each) => each.id === LOCKED),
    "the unlocked line deleted",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.connectors().some((each) => each.id === LOCKED),
    "the line back",
  );
}

/**
 * A free line beside a locked one is reversed from its menu as before; the locked line is not
 * touched by a selection of both, whose menu offers its rows for the free line.
 */
export async function freeLinesStayFree(): Promise<void> {
  const state = await settledHarness();
  // Select the free line, then add the locked one to the selection.
  await clickOnCanvas(state.canvas, middleOf(state, FREE));
  await waitUntil(
    () => state.connectorSelection().includes(FREE),
    "the free line selected",
  );
  await clickOnCanvas(state.canvas, middleOf(state, LOCKED), {
    shiftKey: true,
  });
  await waitUntil(
    () => state.connectorSelection().length === 2,
    "both lines selected",
  );
  const locked = JSON.stringify(lineOf(state, LOCKED));
  const from = String(lineOf(state, FREE).from);
  await rightClickOnCanvas(state.canvas, middleOf(state, FREE));
  await waitUntil(menuOpen, "the menu of both lines");
  expectTrue(
    openMenuLabels().includes("Reverse direction"),
    "the free line's rows",
  );
  expectTrue(openMenuLabels().includes("Lock"), "Lock for the free line");
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  expectEqual(
    JSON.stringify(lineOf(state, LOCKED)),
    locked,
    "the locked line is as it was",
  );
  expectEqual(
    String(lineOf(state, FREE).from),
    from,
    "the free line is as it was",
  );
}
