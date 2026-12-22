/// <reference lib="dom" />
/**
 * @module
 * Four of the six acceptance checks of the one menu system (design 4.5.11, #1700), on a block's
 * right-click menu: no menu rectangle passes the window less `chrome-inset` (check 4), exactly one
 * row has the highlight whatever moved it last, the keyboard or the pointer (check 3), Escape
 * closes the menu and gives the keyboard back to what had it when it opened (check 2),
 * and a press on the board while the menu is leaving reaches the board (check 6). Checks 1 and 5
 * are held by the measure harness (`itemMenu.json`) and by `shortcutFormat.test.ts`.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, rightClickOnCanvas } from "./gestures.ts";
import { menuOpen, menuPanels, pressInMenu } from "./menuPlays.ts";

/**
 * The edge a floating part keeps from the window's, the kit's `chrome-inset`.
 */
const CHROME_INSET = 8;

/**
 * The rows of the menu that carry the highlight now, over every panel open.
 */
function highlightedRows(): Element[] {
  return [...document.querySelectorAll('[role^="menuitem"][data-highlighted="true"]')];
}

/**
 * A menu row of the first panel, by place, as the page draws it.
 */
function rowAt(place: number): HTMLElement {
  const rows = [...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  return expectDefined(rows[place], `row ${place} of the menu`);
}

/**
 * Opens the menu of `id` with a right-click and waits for it.
 */
async function openMenuOf(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await rightClickOnCanvas(state.canvas, at);
  await waitUntil(menuOpen, `the menu of ${id}`);
}

/**
 * The menu of a block stays inside the window less `chrome-inset`, has one highlighted row whether
 * the keyboard or the pointer moved last, closes with Escape to a page element, and lets a press on
 * the board through while it leaves.
 */
export async function menuBehavesAsOneSystem(id: string): Promise<void> {
  const state = await settledHarness();
  // Something that has the keyboard when the menu opens, as the control a person opened it from.
  const opener = document.body.appendChild(document.createElement("button"));
  opener.textContent = "Opener";
  opener.setAttribute("aria-label", "Opener");
  opener.focus();
  await openMenuOf(id);
  // Check 4: every panel inside the window less the inset.
  for (const panel of menuPanels()) {
    const box = panel.getBoundingClientRect();
    expectTrue(
      box.left >= CHROME_INSET - 1 && box.top >= CHROME_INSET - 1 &&
        box.right <= innerWidth - CHROME_INSET + 1 && box.bottom <= innerHeight - CHROME_INSET + 1,
      `a menu panel (${Math.round(box.left)}, ${Math.round(box.top)}, ${Math.round(box.right)}, ${
        Math.round(box.bottom)
      }) inside the window less ${CHROME_INSET}`,
    );
  }
  // Check 3: the keyboard moves the highlight, the pointer then moves it, and one row has it.
  await pressInMenu("ArrowDown");
  expectEqual(highlightedRows().length, 1, "one highlighted row after the keyboard");
  const other = rowAt(3);
  for (const type of ["pointermove", "mousemove", "pointerover", "mouseover"]) {
    other.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" }));
  }
  await animationFrames(2);
  expectEqual(highlightedRows().length, 1, "one highlighted row after the pointer");
  // Check 2: Escape closes the menu and the keyboard goes back to what had it when it opened.
  await pressInMenu("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed by Escape");
  await animationFrames(2);
  expectTrue(document.activeElement === opener, "the keyboard is back on what had it");
  opener.remove();
  // Check 6: a press on the board while a menu leaves reaches the board and clears the selection.
  await rightClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  await waitUntil(menuOpen, "the menu again");
  await pressInMenu("Escape");
  await clickOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  await waitUntil(() => state.selection().length === 0, "the press reaching the board");
  await waitUntil(() => !menuOpen(), "the menu gone");
}
