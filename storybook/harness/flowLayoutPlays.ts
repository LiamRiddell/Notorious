/// <reference lib="dom" />
/**
 * @module
 * Laying blocks out by their connectors from the context toolbar's Layout menu (#551, #552,
 * #1264), on the sticky colors board: the three plain stickies in a row, a joined to b and to c,
 * are laid out as a flow left to right in one change, a in the first column level with the
 * middle of b and c in the second; then top to bottom, a over the middle of b and c. Spread out
 * by connectors, the same three are pulled together to their connectors' length, apart from each
 * other. As a tree from the bottom up, a sits under the middle of b and c; as a mind map, a is in
 * the middle with b on its right and c on its left. The right-click menu's Layout lays them out
 * as a tree left to right. As a radial tree (#1265), a is in the middle with b keeping its place
 * to the right and c across from it; as a circle, the three stand evenly on one ring, c at the top.
 * With c made larger, a grid gives every block a cell as large as c and packing tightly puts c at
 * the corner with a and b under it (#1266).
 */
import { boardToScreen } from "@notorious/canvas";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import { runsSince, toolbarAtRest, toolbarControl, toolbarShown } from "./toolbarPlays.ts";

/**
 * The three plain stickies, a feeding b and c.
 */
const IDS = ["sticky-a", "sticky-b", "sticky-c"];

/**
 * The row labeled `label` in the open menu's panel `panel` (0 the menu, 1 a submenu of it).
 */
function panelRow(label: string, panel: number): HTMLElement {
  const rows = [
    ...(menuPanels()[panel]?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]',
    ) ?? []),
  ];
  // A row is named by its words, or, an icon only tile, by its `aria-label`.
  const row = rows.find((element) =>
    (element.getAttribute("aria-label") ??
      element.querySelector(".nui-menu__text")?.textContent?.trim() ??
      element.textContent?.trim()) === label
  );
  return expectDefined(row, `the ${label} row`);
}

/**
 * Clicks down the open menu's rows named by `path`, one panel each (Layout, an engine, then its
 * direction), and waits for the menu to close.
 */
async function clickMenuPath(path: readonly string[]): Promise<void> {
  for (const [panel, label] of path.entries()) {
    await waitUntil(
      () => menuPanels().length > panel,
      `the menu holding ${label}`,
    );
    await animationFrames(2);
    panelRow(label, panel).click();
  }
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * Opens the toolbar's menu control `control` (named `name` in a failure) and clicks down its
 * rows named by `path`.
 */
async function clickToolbarMenuPath(
  control: string,
  name: string,
  path: readonly string[],
): Promise<void> {
  toolbarControl(control).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
  );
  await waitUntil(menuOpen, `the ${name} menu`);
  await clickMenuPath(path);
}

/**
 * Opens the toolbar's Layout menu and clicks down its rows named by `path`.
 */
export async function clickLayoutRow(
  ...path: readonly string[]
): Promise<void> {
  await clickToolbarMenuPath("layout.align.layout", "Layout", path);
}

/**
 * Opens the toolbar's Align popover and presses its row named `label`: the edges, Distribute,
 * Tidy up and Remove overlaps, which stayed there when the layouts moved to Layout (#1264). The
 * popover is one island of glyph tiles and labeled rows, not a menu of panels, and a tile is named
 * by its `aria-label` (#1737, design specification 4.21).
 */
export async function clickAlignRow(label: string): Promise<void> {
  toolbarControl("layout.align.align").dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
  );
  await waitUntil(menuOpen, "the Align menu");
  await animationFrames(2);
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) =>
    (each.getAttribute("aria-label") ?? each.textContent?.trim()) === label
  );
  expectDefined(row, `the ${label} row`).click();
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * Where each of the three stickies is, as x then y for each in turn, so the list compares item
 * by item; a sticky that is gone reads as NaN.
 */
function placesOf(state: HarnessState): number[] {
  return IDS.flatMap((id) => {
    const block = state.block(id);
    return block === undefined ? [Number.NaN, Number.NaN] : [block.x, block.y];
  });
}

/**
 * The stickies joined a to b and a to c, selected, with the bar over them.
 */
async function joinedAndSelected(): Promise<HarnessState> {
  const state = await settledHarness();
  state.run("board.connector.add", {
    id: "flow-ab",
    from: "sticky-a",
    to: "sticky-b",
  });
  state.run("board.connector.add", {
    id: "flow-ac",
    from: "sticky-a",
    to: "sticky-c",
  });
  await waitUntil(() => state.connectors().length === 2, "the two connectors");
  state.select(IDS);
  await waitUntil(toolbarShown, "the toolbar over the selection");
  await toolbarAtRest();
  return state;
}

/**
 * Left to right, then top to bottom, each one change from the Layout menu's Flow.
 */
export async function layOutAsFlow(): Promise<void> {
  const state = await joinedAndSelected();
  const from = state.log().length;
  await clickLayoutRow("Flow", "Left to right");
  // a in the first column level with the middle of b and c, 40 apart in the second, 120 along.
  await waitUntil(
    () => state.block("sticky-b")?.x === 340,
    "b in the second column",
  );
  expectSameList(
    placesOf(state),
    [0, 640, 340, 520, 340, 760],
    "left to right",
  );
  await clickLayoutRow("Flow", "Top to bottom");
  await waitUntil(
    () => state.block("sticky-b")?.y === 840,
    "b in the second row",
  );
  expectSameList(
    placesOf(state),
    [130, 520, 0, 840, 260, 840],
    "top to bottom",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.layout", "board.block.layout"],
    "one change each",
  );
  await toolbarAtRest();
}

/**
 * Spread out by connectors, one change from the Layout menu: b and c gather round a, each at its
 * connector's length.
 */
export async function spreadOutByConnectors(): Promise<void> {
  const state = await joinedAndSelected();
  const from = state.log().length;
  const before = placesOf(state);
  await clickLayoutRow("Spread out by connectors");
  await waitUntil(
    () =>
      runsSince(state, from).length === 1 &&
      placesOf(state).join() !== before.join(),
    "the blocks spread",
  );
  // a stays near where it was, b and c each a connector's length from it and apart from each other.
  expectSameList(placesOf(state), [22, 477, 310, 721, 390, 394], "spread out");
  expectSameList(runsSince(state, from), ["board.block.layout"], "one change");
  await toolbarAtRest();
}

/**
 * As a tree from the bottom up, then as a mind map, each one change from the Layout menu: the
 * tree puts b and c in the top row and a under their middle; the mind map puts a in the middle,
 * b on its right and c on its left, all level.
 */
export async function layOutAsTreeAndMindMap(): Promise<void> {
  const state = await joinedAndSelected();
  const from = state.log().length;
  await clickLayoutRow("Tree", "Bottom to top");
  await waitUntil(() => state.block("sticky-a")?.y === 840, "a under b and c");
  // b and c 40 apart in the top row, a 120 under them and centered.
  expectSameList(
    placesOf(state),
    [130, 840, 0, 520, 260, 520],
    "a tree from the bottom up",
  );
  await clickLayoutRow("Mind map");
  await waitUntil(() => state.block("sticky-c")?.x === 0, "c on the left");
  expectSameList(placesOf(state), [340, 520, 680, 520, 0, 520], "a mind map");
  expectSameList(
    runsSince(state, from),
    ["board.block.layout", "board.block.layout"],
    "one change each",
  );
  await toolbarAtRest();
}

/**
 * Where each of the three stickies is, to the nearest board unit: a radial tree or a circle puts
 * blocks on a ring, at fractions of a unit.
 */
function roundedPlacesOf(state: HarnessState): number[] {
  return placesOf(state).map((value) => Math.round(value));
}

/**
 * As a radial tree, then as a circle, each one change from the Layout menu: the radial tree puts
 * a in the middle, b on its right where it stood and c across from b, all level; the circle puts
 * c, now first along the board, at the top and a and b a third of the turn on either side of it.
 */
export async function layOutAsRadialAndCircle(): Promise<void> {
  const state = await joinedAndSelected();
  const from = state.log().length;
  await clickLayoutRow("Radial");
  await waitUntil(() => roundedPlacesOf(state)[0] === 417, "a in the middle");
  // b and c each a ring out from a: half of a's diagonal, half of theirs and 120 between.
  expectSameList(
    roundedPlacesOf(state),
    [417, 520, 835, 520, 0, 520],
    "a radial tree",
  );
  await clickLayoutRow("Circle");
  // c now stands first along the board, so it takes the top and the walk goes on to a, then b.
  await waitUntil(
    () => roundedPlacesOf(state)[5] === 520,
    "c at the top of the ring",
  );
  expectSameList(
    roundedPlacesOf(state),
    [337, 812, 0, 812, 169, 520],
    "a circle",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.layout", "board.block.layout"],
    "one change each",
  );
  await toolbarAtRest();
}

/**
 * The right-click menu has no Layout row (ADR-0417 N1, #1788: the eight groups of the one menu
 * order hold no layout), its Arrange submenu only the four ways to stack; Layout is the toolbar's
 * cell. With the three stickies selected, the menu is checked for that, closed, and Layout, Tree,
 * Left to right is run from the toolbar: one change, a level with the middle of b and c in the
 * next column.
 */
export async function layOutFromTheRightClickMenu(): Promise<void> {
  const state = await joinedAndSelected();
  const from = state.log().length;
  // The middle of sticky a, which is selected, so the menu is the selection's.
  await rightClickOnCanvas(
    state.canvas,
    boardToScreen(state.camera(), { x: 110, y: 620 }),
  );
  await waitUntil(menuOpen, "the selection's menu");
  expectSameList(state.selection(), IDS, "the three still selected");
  const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((row) =>
    (row.textContent ?? "").trim()
  );
  expectTrue(
    rows.some((row) => row.startsWith("Arrange")) && !rows.some((row) => row.startsWith("Layout")),
    "the right-click menu to hold Arrange and no Layout row",
  );
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  await clickLayoutRow("Tree", "Left to right");
  await waitUntil(
    () => state.block("sticky-b")?.x === 340,
    "b in the second column",
  );
  expectSameList(
    placesOf(state),
    [0, 640, 340, 520, 340, 760],
    "a tree left to right",
  );
  expectSameList(runsSince(state, from), ["board.block.layout"], "one change");
}

/**
 * As a grid, then packed tightly, each one change from the Layout menu (#1266), with sticky c
 * made larger first. The grid's cells are as large as c, two columns: a and b each in the middle
 * of a cell on the first row and c on the second. Packed, c takes the corner and a and b go side
 * by side under it, the nearest a square.
 */
export async function layOutAsGridThenPack(): Promise<void> {
  const state = await settledHarness();
  state.run("board.block.resize", { id: "sticky-c", w: 460, h: 420 });
  await waitUntil(() => state.block("sticky-c")?.w === 460, "c made larger");
  state.select(IDS);
  await waitUntil(toolbarShown, "the toolbar over the selection");
  await toolbarAtRest();
  const from = state.log().length;
  await clickLayoutRow("Grid");
  await waitUntil(
    () => state.block("sticky-c")?.y === 980,
    "c on the grid's second row",
  );
  // Cells 460 by 420, 40 apart, from the corner at 0, 520: a and b in the middle of theirs.
  expectSameList(placesOf(state), [120, 630, 620, 630, 0, 980], "a grid");
  await clickLayoutRow("Pack tightly");
  await waitUntil(() => state.block("sticky-c")?.y === 630, "c at the corner");
  expectSameList(
    placesOf(state),
    [0, 1090, 260, 1090, 0, 630],
    "packed tightly",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.layout", "board.block.layout"],
    "one change each",
  );
  await toolbarAtRest();
}
