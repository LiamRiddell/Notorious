/// <reference lib="dom" />
/**
 * @module
 * Play steps for a sticky's shape and size (#116, #43): the sticky's bar starts with its shape,
 * named; the menu offers Square and Rectangle with the shape now checked; Rectangle makes a square
 * sticky half again as wide as it is high about its middle, as one change, drawn so on the board.
 * Three S stickies of both shapes made M from the size menu in one change, and back with Ctrl Z.
 */
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { menuPanels } from "./menuPlays.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * Opens More's menu on the bar and then its Shape row, whose submenu holds Square and Rectangle:
 * the shape is the menu's row and not a bar cell (`docs/product/blocks/sticky.md` section 6).
 */
async function openShapeSubmenu(): Promise<void> {
  toolbarControl("more").click();
  await waitUntil(() => menuPanels().length > 0, "More's menu");
  const rows = [...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const shape = rows.find((row) =>
    row.querySelector(".nui-menu__text")?.textContent?.trim() === "Shape"
  );
  expectDefined(shape, "the Shape row in More").click();
  await waitUntil(() => menuPanels().length > 1, "the Shape submenu");
  await animationFrames(2);
}

/**
 * A menu row's check as the menu tells it: `true`, `false`, or `none` when it says nothing.
 */
function checkedOf(row: HTMLElement): string {
  return row.getAttribute("aria-checked") ?? "none";
}

/**
 * The checks of the Shape submenu's two rows for the stickies `ids`, with the menu closed after.
 */
async function shapeChecksFor(
  state: Awaited<ReturnType<typeof settledHarness>>,
  ids: readonly string[],
): Promise<string[]> {
  state.select(ids);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
  await openShapeSubmenu();
  const rows = [...(menuPanels()[1]?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  const checks = rows.map(checkedOf);
  await pressKey("Escape");
  await pressKey("Escape");
  await waitUntil(() => menuPanels().length === 0, "the menus closed");
  return checks;
}

/**
 * The Shape row checks the shape the selection has: Square for a square sticky, Rectangle for a
 * rectangle, neither for both together (#2847).
 */
export async function shapeRowChecksTheShape(): Promise<void> {
  const state = await settledHarness();
  expectSameList(await shapeChecksFor(state, ["sticky-square"]), ["true", "false"], "a square");
  expectSameList(
    await shapeChecksFor(state, ["sticky-rectangle"]),
    ["false", "true"],
    "a rectangle",
  );
  expectSameList(
    await shapeChecksFor(state, ["sticky-square", "sticky-rectangle"]),
    ["false", "false"],
    "a mixed selection checks neither",
  );
}

/**
 * The open menu's radio row named `label`.
 */
function menuRow(label: string): HTMLElement {
  const row = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((each) => (each.textContent ?? "").trim() === label);
  expectTrue(row !== undefined, `the ${label} row`);
  return row;
}

/**
 * The square sticky selected: its Shape row in More shows Square checked; Rectangle makes it 300 by
 * 200 about its middle in one change, its text and color kept, and the board draws it so.
 */
export async function stickyBecomesRectangle(): Promise<void> {
  const state = await settledHarness();
  state.select(["sticky-switch"]);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
  expectTrue(
    !toolbarControls().some((control) => control.includes("shape")),
    "no shape cell on the bar",
  );
  // The submenu: the two shapes.
  await openShapeSubmenu();
  const shapes = [...(menuPanels()[1]?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  expectSameList(
    shapes.map((row) => (row.querySelector(".nui-menu__text")?.textContent ?? "").trim()),
    ["Square", "Rectangle"],
    "the two shapes",
  );
  expectSameList(shapes.map(checkedOf), ["true", "false"], "Square checked on a square sticky");
  const from = state.log().length;
  const before = state.block("sticky-switch");
  expectDefined(shapes[1], "the Rectangle row").click();
  await waitUntil(
    () => state.block("sticky-switch")?.style.stickyShape === "rectangle",
    "a rectangle",
  );
  expectSameList(runsSince(state, from), ["board.sticky.shape"], "one change");
  // Its box: half again as wide about its middle, and drawn so.
  const after = state.block("sticky-switch");
  expectSameList(
    [after?.w, after?.h, after?.x, after?.text, after?.style.fill],
    [300, 200, (before?.x ?? 0) - 50, "Switch me", "light_blue"],
    "half again as wide about its middle, text and color kept",
  );
  await animationFrames(3);
  const drawn = state.blockBounds("sticky-switch");
  expectTrue(drawn !== undefined, "drawn on the board");
  expectNear(
    (drawn?.w ?? 0) / (drawn?.h ?? 1),
    1.5,
    0.02,
    "drawn half again as wide",
  );
  await toolbarAtRest();
}

/**
 * The sticky bar's size menu.
 */
const SIZE = "sticky.size.size";

/**
 * Each sticky's width and height, by id.
 */
function sizes(
  state: Awaited<ReturnType<typeof settledHarness>>,
  ids: readonly string[],
) {
  return ids.map((id) => [state.block(id)?.w, state.block(id)?.h]);
}

/**
 * Three S stickies, two square and one rectangle: the size cell reads S; M makes all three M of
 * their shape in one change; one Ctrl Z brings all three back.
 */
export async function stickiesToMedium(): Promise<void> {
  const state = await settledHarness();
  const three = ["sticky-square", "sticky-rectangle", "sticky-switch"];
  state.select(three);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
  expectEqual(toolbarControl(SIZE).textContent?.trim(), "S", "the size cell");
  const before = sizes(state, three);
  // M from the menu: one change, each M of its shape.
  toolbarControl(SIZE).click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "the size menu",
  );
  const from = state.log().length;
  menuRow("M").click();
  await waitUntil(() => state.block("sticky-square")?.h === 300, "M");
  expectSameList(runsSince(state, from), ["board.sticky.size"], "one change");
  expectSameList(
    sizes(state, three).map((size) => size.join(" by ")),
    ["300 by 300", "450 by 300", "300 by 300"],
    "each M of its shape",
  );
  await waitUntil(
    () => toolbarControl(SIZE).textContent?.trim() === "M",
    "the cell reading M",
  );
  // One Ctrl Z brings all three back.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block("sticky-square")?.h === 200, "back to S");
  expectSameList(
    sizes(state, three).map((size) => size.join(" by ")),
    before.map((size) => size.join(" by ")),
    "all three back",
  );
}
