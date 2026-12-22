/// <reference lib="dom" />
/**
 * @module
 * Menus at the edges of the window (#1110): a right click close to the right edge, the bottom edge
 * or the corner opens the board's menu and its Add submenu, and every panel of them lies whole
 * inside the window; the board menu's Preferences submenu, which is wider than the menu it opens
 * from, does too. A menu taller than the window's room scrolls and says so with a shadow at the
 * edge that has more rows. The Add submenu, eleven rows that scroll, has one row in the tab order
 * (#1433).
 */
import { expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, rightClickOnCanvas } from "./gestures.ts";
import { expectOneTabStop, menuOpen, menuPanels, pressInMenu } from "./menuPlays.ts";

/**
 * How near an edge a story right-clicks, in pixels.
 */
const NEAR_EDGE = 6;

/**
 * Where a story right-clicks.
 */
export type EdgePlace = "right" | "bottom" | "corner";

/**
 * Checks every panel of the open menu, the menu and each submenu open from it, lies whole inside
 * the window.
 */
export function expectPanelsInsideWindow(what: string): void {
  const panels = menuPanels();
  expectTrue(panels.length > 0, `${what}: a menu is open`);
  for (const panel of panels) expectInsideWindow(panel, what);
}

/**
 * Checks an element lies whole inside the window.
 */
export function expectInsideWindow(element: Element, what: string): void {
  const view = document.documentElement;
  const box = element.getBoundingClientRect();
  const where = `left ${box.left}, top ${box.top}, right ${box.right}, bottom ${box.bottom}`;
  expectTrue(
    box.left >= 0 && box.top >= 0 && box.right <= view.clientWidth &&
      box.bottom <= view.clientHeight,
    `${what}: in a window of ${view.clientWidth} by ${view.clientHeight} at ${where}`,
  );
}

/**
 * How visible a menu's shadow at its `edge` is, from 0 to 1.
 */
function cueOpacity(panel: HTMLElement, edge: "before" | "after"): number {
  return Number(getComputedStyle(panel, `::${edge}`).opacity);
}

/**
 * Checks that a menu that scrolls shows it: a menu with more rows than its height holds draws a
 * shadow under its foot while at the top, none above; scrolled to the end, the shadow is above
 * and none under. A menu that does not scroll shows neither. Leaves the menu at the top.
 */
export async function expectScrollCue(panel: HTMLElement, what: string): Promise<void> {
  const scrolls = panel.scrollHeight > panel.clientHeight + 1;
  panel.scrollTop = 0;
  await animationFrames(2);
  if (!scrolls) {
    expectTrue(cueOpacity(panel, "after") === 0, `${what}: no shadow under a menu that fits`);
    return;
  }
  // The shadows fade over 120 ms, so each reading waits for it.
  await waitUntil(
    () => cueOpacity(panel, "after") > 0.9,
    `${what}: a shadow says there are rows below`,
  );
  expectTrue(cueOpacity(panel, "before") < 0.1, `${what}: no shadow above the first row`);
  panel.scrollTop = panel.scrollHeight;
  await waitUntil(
    () => cueOpacity(panel, "before") > 0.9,
    `${what}: a shadow says there are rows above`,
  );
  expectTrue(cueOpacity(panel, "after") < 0.1, `${what}: no shadow under the last row`);
  panel.scrollTop = 0;
  await waitUntil(
    () => cueOpacity(panel, "after") > 0.9,
    `${what}: the shadow back under the menu`,
  );
}

/**
 * Checks that a menu with a submenu open shows no scroll shadow (#1186): the kit stops the menu
 * scrolling while the submenu is open, and the submenu drawn inside it makes it read taller than
 * it is, which put the shadow over its last row.
 */
export async function expectNoCueWhileSubmenuOpen(menu: HTMLElement, what: string): Promise<void> {
  expectTrue(menu.dataset["submenuOpen"] === "true", `${what}: the menu has a submenu open`);
  // The shadows fade over 120 ms, so the reading waits for it.
  await waitUntil(
    () => cueOpacity(menu, "after") === 0 && cueOpacity(menu, "before") === 0,
    `${what}: no shadow over the menu's rows while its submenu is open`,
  );
  expectTrue(menu.dataset["more"] === undefined, `${what}: the menu says it has nothing beyond`);
}

/**
 * Where a right click lands for a place: a few pixels from the edge it names.
 */
function pointFor(place: EdgePlace, width: number, height: number): { x: number; y: number } {
  return {
    x: place === "bottom" ? width / 2 : width - NEAR_EDGE,
    y: place === "right" ? height / 2 : height - NEAR_EDGE,
  };
}

/**
 * A right click near the window's `place` opens the board's menu, then its Add submenu: every
 * panel of both inside the window, and the submenu's first row its one tab stop (#1433).
 */
export async function menuStaysInsideTheWindow(place: EdgePlace): Promise<void> {
  const state = await settledHarness();
  const at = pointFor(place, state.canvas.clientWidth, state.canvas.clientHeight);
  await rightClickOnCanvas(state.canvas, at);
  await waitUntil(menuOpen, "the board's menu");
  await animationFrames(2);
  expectPanelsInsideWindow(`the menu at the ${place}`);
  const menu = menuPanels()[0];
  if (menu !== undefined) await expectScrollCue(menu, `the menu at the ${place}`);
  // Down to the Add row, past Paste here, Paste in place and Select all, and its submenu open.
  for (let step = 0; step < 3; step++) await pressInMenu("ArrowDown");
  await pressInMenu("ArrowRight");
  await waitUntil(() => menuPanels().length > 1, "the Add submenu");
  await animationFrames(2);
  expectPanelsInsideWindow(`the Add submenu at the ${place}`);
  await expectOneTabStop(menuPanels()[1], "Note here", `the Add submenu at the ${place}`);
  if (menu !== undefined) await expectNoCueWhileSubmenuOpen(menu, `the menu at the ${place}`);
}
