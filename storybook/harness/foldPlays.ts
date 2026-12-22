/// <reference lib="dom" />
/**
 * @module
 * Folding a flow away (#550, ADR-0139), on the sticky colors board: a leads to b and b to c, and
 * gray leads to c too. Collapse flow on a's right-click menu hides b and both its connectors,
 * while c stays, since gray still leads to it; a shows `+1` under it. A press on that count
 * unfolds a as one change, and b and its connectors are drawn again.
 */
import { foldBadgeRect } from "@notorious/canvas";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen } from "./menuPlays.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * Draws a to b, b to c and gray to c, and waits for the three lines.
 */
async function drawFlow(state: HarnessState): Promise<void> {
  state.run("board.connector.add", {
    id: "flow-ab",
    from: "sticky-a",
    to: "sticky-b",
  });
  state.run("board.connector.add", {
    id: "flow-bc",
    from: "sticky-b",
    to: "sticky-c",
  });
  state.run("board.connector.add", {
    id: "flow-gc",
    from: "sticky-gray",
    to: "sticky-c",
  });
  await waitUntil(
    () => state.connectors().length === 3,
    "the three connectors",
  );
}

/**
 * Chooses the row labeled `label` on the open menu.
 */
function choose(label: string): void {
  const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const nameOf = (element: HTMLElement) =>
    element.querySelector(".nui-menu__text")?.textContent?.trim() ?? "";
  const row = rows.find((element) => nameOf(element) === label);
  expectDefined(row, `the ${label} row (the menu has ${rows.map(nameOf).join(", ")})`).click();
}

/**
 * The connectors drawn now.
 */
function drawnLines(state: HarnessState): string[] {
  return [...state.connectorPaths().keys()].sort();
}

/**
 * Collapse flow hides what only a leads to; a press on its count shows it again.
 */
export async function foldAFlow(): Promise<void> {
  const state = await settledHarness();
  await drawFlow(state);
  // The view on gray and the three plain stickies under it, with room for a's count.
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await waitUntil(
    () => drawnLines(state).length === 3,
    "the three lines drawn",
  );
  await rightClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen("sticky-a"), "a"),
  );
  await waitUntil(menuOpen, "the menu of sticky-a");
  const from = state.log().length;
  choose("Collapse flow");
  await waitUntil(() => state.concealed("sticky-b"), "b folded away");
  expectTrue(state.block("sticky-a")?.folded === true, "a folded");
  expectTrue(!state.concealed("sticky-c"), "c stays, since gray leads to it");
  expectTrue(!state.concealed("sticky-a"), "a shows itself");
  await waitUntil(
    () => drawnLines(state).join() === "flow-gc",
    "only gray's line drawn",
  );
  expectSameList(runsSince(state, from), ["board.block.fold"], "one change");
  // a shows how many its fold hides, and a press there unfolds it.
  await waitUntil(
    () => (state.overlay()?.foldBadges ?? []).length === 1,
    "a's count",
  );
  const badge = expectDefined(state.overlay()?.foldBadges?.[0], "the badge");
  expectTrue(badge.count === 1, `a hides one block (${badge.count})`);
  const box = foldBadgeRect(badge, state.camera());
  await clickOnCanvas(state.canvas, {
    x: box.x + box.w / 2,
    y: box.y + box.h / 2,
  });
  await waitUntil(() => !state.concealed("sticky-b"), "b shown again");
  expectTrue(state.block("sticky-a")?.folded === undefined, "a unfolded");
  await waitUntil(
    () => drawnLines(state).length === 3,
    "the three lines drawn again",
  );
  expectTrue(state.selection().length <= 1, "the press selected nothing new");
}
