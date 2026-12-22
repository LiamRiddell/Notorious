/// <reference lib="dom" />
/**
 * @module
 * The shape toolbar's plays (#92), on the board of every outline (fixtures.ts, `shapesBoard`): one
 * shape's bar in the reference whiteboard's order, its type cell naming the outline; the type menu,
 * a library of one category at a time (#1029), turning a rectangle into an oval in one
 * `board.shape.switch`, and into a decision once Flowchart is picked from its dropdown; two shapes
 * of different outlines and fills showing Mixed; and the fill's popover choosing Blue, one change,
 * then the border's popover left open for the picture.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { animationFrames } from "./gestures.ts";
import { openPopup } from "./referenceToolbarPlays.ts";
import { closeStylePopover } from "./popoverPlays.ts";
import { BASIC_OUTLINES, categoryLabels, pickCategory } from "./shapePlays.ts";
import { wordShowsWhole } from "./stickyFitPlays.ts";
import {
  kindControls,
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarElement,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The shape's type cell.
 */
const TYPE = "shape.type.type";

/**
 * The shape's fill and border cells, the same sections a note's are.
 */
export const FILL = "style.fill.board.none.custom.fillOpacity.style";
const BORDER = "style.border.board.none.custom.borderOpacity.borderStyle.borderWidth.style";

/**
 * Selects `ids` and waits for the bar over them.
 */
export async function selectShapes(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await waitUntil(toolbarShown, `the toolbar over ${ids.join(", ")}`);
  await toolbarAtRest();
}

/**
 * The open type menu, or null.
 */
function typeLibrary(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-toolbar-library]");
}

/**
 * Opens the type menu from its cell and answers it once it is drawn.
 */
async function openTypeMenu(): Promise<HTMLElement> {
  toolbarControl(TYPE).click();
  await waitUntil(() => typeLibrary() !== null, "the type menu");
  return expectDefined(typeLibrary() ?? undefined, "the type menu");
}

/**
 * The chosen category's tiles: the menu's last flyout, under the dropdown, so a Recent tile of
 * the same outline is never the one found.
 */
function categoryFlyout(library: HTMLElement): HTMLElement {
  const flyouts = [
    ...library.querySelectorAll<HTMLElement>(".nui-tool-flyout"),
  ];
  return expectDefined(flyouts.at(-1), "the category's tiles");
}

/**
 * The chosen category's tile named `label`.
 */
function categoryTile(library: HTMLElement, label: string): HTMLElement {
  const tiles = [
    ...categoryFlyout(library).querySelectorAll<HTMLElement>(
      "[data-flyout-item]",
    ),
  ];
  const tile = tiles.find((each) => (each.textContent ?? "").trim() === label);
  return expectDefined(tile, `the ${label} tile`);
}

/**
 * One shape's bar: its type first, then its text and look, Lock and More; the type named.
 */
export async function shapeBarOne(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-hexagon"]);
  expectSameList(
    toolbarControls(),
    kindControls("shape"),
    "the shape's controls",
  );
  expectEqual(toolbarControls()[0], TYPE, "the type first");
  expectEqual(
    toolbarControl(TYPE).getAttribute("aria-label"),
    "Shape: Hexagon",
    "its type",
  );
}

/**
 * The type menu: a library opened on Basic, the rectangle's category, its 20 outlines with the
 * rectangle checked, and Oval turning the rectangle into an oval in one change, its text and fill
 * kept.
 */
export async function shapeTypeMenu(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-rectangle"]);
  const library = await openTypeMenu();
  // The menu opens on Basic, the rectangle's category, with the rectangle checked.
  expectEqual(
    categoryLabels(library).length,
    BASIC_OUTLINES,
    "Basic's outlines",
  );
  expectTrue(
    !categoryLabels(library).includes("Decision"),
    "no flowchart tile",
  );
  const rectangle = categoryTile(library, "Rectangle");
  expectEqual(
    rectangle.getAttribute("aria-checked"),
    "true",
    "Rectangle checked",
  );
  // Picking Oval is one change that keeps the shape's text and fill.
  const from = state.log().length;
  categoryTile(library, "Oval").click();
  await waitUntil(
    () => state.block("shape-rectangle")?.style.shape === "circle",
    "an oval",
  );
  expectSameList(runsSince(state, from), ["board.shape.switch"], "one change");
  const oval = state.block("shape-rectangle");
  expectSameList(
    [oval?.text, oval?.style.fill],
    ["Rectangle", "light_yellow"],
    "kept",
  );
  await waitUntil(
    () => toolbarControl(TYPE).getAttribute("aria-label") === "Shape: Oval",
    "Oval named",
  );
  await waitUntil(() => typeLibrary() === null, "the type menu closed");
  await toolbarAtRest();
}

/**
 * The type menu's dropdown picks Flowchart, its open list drawn over the tiles so its option is
 * the one pressed, and Decision turns the rectangle into a decision in one change (#1029).
 */
export async function shapeTypeFromCategory(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-rectangle"]);
  const library = await openTypeMenu();
  await pickCategory(library, "Flowchart");
  expectTrue(!categoryLabels(library).includes("Hexagon"), "no Basic tile");
  const from = state.log().length;
  categoryTile(library, "Decision").click();
  await waitUntil(
    () => state.block("shape-rectangle")?.style.shape === "flow_chart_decision",
    "a decision",
  );
  expectSameList(runsSince(state, from), ["board.shape.switch"], "one change");
  await waitUntil(
    () => toolbarControl(TYPE).getAttribute("aria-label") === "Shape: Decision",
    "Decision named",
  );
  await waitUntil(() => typeLibrary() === null, "the type menu closed");
  await toolbarAtRest();
}

/**
 * The type menu left open over the oval for the picture: its search, the dropdown on Basic, and
 * Basic's outlines each drawn as itself, Oval checked.
 */
export async function shapeTypeMenuOpen(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-circle"]);
  const library = await openTypeMenu();
  expectTrue(
    library.querySelector("input[type='search']") !== null,
    "the search field",
  );
  expectTrue(
    library.querySelector("[data-library-categories]") !== null,
    "the dropdown",
  );
  expectEqual(
    categoryTile(library, "Oval").getAttribute("aria-checked"),
    "true",
    "Oval checked",
  );
  const drawn = [
    ...categoryFlyout(library).querySelectorAll("[data-flyout-item]"),
  ].filter(
    (tile) => tile.querySelector("svg") !== null,
  );
  expectEqual(drawn.length, BASIC_OUTLINES, "every Basic outline drawn");
}

/**
 * Two shapes of different outlines and fills: the type says Mixed, and the fill's popover opens
 * with no color checked.
 */
export async function shapeBarMixed(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-rectangle", "shape-round_rectangle"]);
  expectEqual(
    toolbarControl(TYPE).getAttribute("aria-label"),
    "Shape: Mixed",
    "Mixed type",
  );
  const popup = await openPopup(FILL);
  expectTrue(
    popup.querySelector('[data-swatch][aria-checked="true"]') === null,
    "none checked",
  );
  await toolbarAtRest();
}

/**
 * The fill's popover chooses Blue for the shape in one change; then the border's popover is left
 * open for the picture.
 */
export async function shapeFillBlue(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-triangle"]);
  const popup = await openPopup(FILL);
  const blue = popup.querySelector('[data-swatch="blue"]');
  expectTrue(blue instanceof HTMLElement, "the Blue swatch");
  // Choosing Blue sends nothing while the popover is open (#1708).
  const from = state.log().length;
  blue.click();
  await animationFrames(2);
  expectSameList(runsSince(state, from), [], "nothing sent while it is open");
  // Opening the border's popover swaps out the fill's, setting Blue in a single style command,
  // and offers three line styles.
  toolbarControl(BORDER).click();
  await waitUntil(
    () => toolbarControl(BORDER).getAttribute("aria-expanded") === "true",
    "the border's popover open",
  );
  await waitUntil(
    () => state.block("shape-triangle")?.style.fill === "blue",
    "the shape blue",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  const border = toolbarElement().querySelector("[data-toolbar-popup]");
  expectTrue(border !== null, "the border's popover");
  expectEqual(
    border.querySelectorAll("[data-line]").length,
    3,
    "solid, dashed and dotted",
  );
}

/**
 * Switching a rectangle with text that a line leaves to an oval (#114): one `board.shape.switch`,
 * its text, box and line kept, and the line's end moved at once onto the oval's edge.
 */
export async function shapeSwitchKeepsLine(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-plan"]);
  const before = state.connectorPaths().get("line-ship")?.start;
  expectTrue(before !== undefined, "the line drawn");
  const library = await openTypeMenu();
  const from = state.log().length;
  categoryTile(library, "Oval").click();
  await waitUntil(
    () => state.block("shape-plan")?.style.shape === "circle",
    "an oval",
  );
  expectSameList(runsSince(state, from), ["board.shape.switch"], "one change");
  const plan = state.block("shape-plan");
  expectSameList(
    [plan?.text, plan?.x, plan?.y, plan?.w, plan?.h],
    ["Plan", 0, 0, 240, 140],
    "kept",
  );
  const line = state.connectors().find((each) => each.id === "line-ship");
  expectSameList(
    [line?.from, line?.to],
    ["shape-plan", "sticky-ship"],
    "the line kept",
  );
  // The end sits on the oval: inside the box, on the ellipse within a unit.
  const onOval = () => {
    const end = state.connectorPaths().get("line-ship")?.start;
    if (end === undefined) return false;
    const across = (end.x - 120) / 120;
    const down = (end.y - 70) / 70;
    return Math.abs(Math.hypot(across, down) - 1) < 0.02 &&
      Math.hypot(end.x - before.x, end.y - before.y) > 5;
  };
  await waitUntil(onOval, "the line's end on the oval");
  await waitUntil(
    () => toolbarControl(TYPE).getAttribute("aria-label") === "Shape: Oval",
    "Oval named",
  );
  await toolbarAtRest();
  // The sticky the line ends on shows its one word whole (#694).
  await wordShowsWhole("sticky-ship", "Ship");
}

/**
 * A custom color (#219): the fill's + opens the picker, `1a2b3c` and Enter fill the shape with it
 * in one change, and it joins My colors after the palette, still there when the popover opens
 * again; a right-click on it offers Remove, which takes it out and leaves the shape's fill.
 */
export async function shapeCustomFill(): Promise<void> {
  const state = await settledHarness();
  await selectShapes(state, ["shape-triangle"]);
  await typeCustomFill(state);
  // Closed with the session's one change (#1708), then opened again: the color is in My colors,
  // checked.
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") === null,
    "closed",
  );
  const popup = await openPopup(FILL);
  await removeCustomFill(state, popup);
}

/**
 * Opens the fill's picker from the + and fills the selected triangle with `1a2b3c` on Enter, in
 * one change.
 */
async function typeCustomFill(state: HarnessState): Promise<void> {
  const popup = await openPopup(FILL);
  // The + opens the picker, whose hex field takes the color.
  const add = popup.querySelector("[data-add-color]");
  expectTrue(add instanceof HTMLElement, "the +");
  add.click();
  await waitUntil(
    () => popup.querySelector("[data-color-picker]") !== null,
    "the picker",
  );
  const hex = popup.querySelector('input[aria-label="Custom color"]');
  expectTrue(hex instanceof HTMLInputElement, "the hex field");
  typeInto(hex, "1a2b3c");
  const from = state.log().length;
  hex.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  // Closing the popover sets the session's color as one change (#1708).
  await closeStylePopover();
  await waitUntil(
    () => state.block("shape-triangle")?.style.fill === "#1a2b3c",
    "the fill",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
}

/**
 * Finds the custom color in the reopened popover, checks it is the shape's fill, and removes it
 * from My colors through its right-click menu, leaving the shape's fill alone.
 */
async function removeCustomFill(state: HarnessState, popup: HTMLElement): Promise<void> {
  const mine = popup.querySelector('[data-swatch="#1a2b3c"]');
  expectTrue(mine instanceof HTMLElement, "the color in My colors");
  expectEqual(
    mine.getAttribute("aria-checked"),
    "true",
    "checked, the shape's fill",
  );
  // A right-click on the swatch offers Remove.
  mine.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 40,
    }),
  );
  await waitUntil(
    () => document.querySelector('[role="menuitem"]') !== null,
    "the Remove menu",
  );
  const remove = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((row) => (row.textContent ?? "").includes("Remove"));
  expectTrue(remove !== undefined, "Remove");
  remove.click();
  await waitUntil(
    () => popup.querySelector('[data-swatch="#1a2b3c"]') === null,
    "removed",
  );
  expectEqual(
    state.block("shape-triangle")?.style.fill,
    "#1a2b3c",
    "the shape keeps it",
  );
}
