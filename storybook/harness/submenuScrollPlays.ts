/// <reference lib="dom" />
/**
 * @module
 * A submenu that scrolls (#1433): a menu opened near the window's edge whose Add submenu holds
 * twelve rows, past the 384 pixels the kit's menu shows whole. The play walks into the submenu by
 * the keys, to its last row and back, and moves the pointer over it. The submenu lies inside the
 * window, scrolls, and keeps one row in the tab order, the row the keys or the pointer are on, so
 * assistive technology and the accessibility check find keyboard access to its scroll.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectInsideWindow } from "./menuEdgePlays.ts";
import { expectOneTabStop, focusedLabel, menuPanels, pressInMenu, rowLabels } from "./menuPlays.ts";

/**
 * The twelve rows of the story's Add submenu: the board's eleven and one more, as the next kind
 * with an add tool brings.
 */
export const TWELVE_ROWS: readonly string[] = Object.freeze([
  "Note here",
  "Sticky here",
  "Frame here",
  "Shape here",
  "Text block here",
  "Stamp here",
  "Table here",
  "Mermaid diagram here",
  "Timeline here",
  "New sub board",
  "Link a board",
  "Image",
]);

/**
 * The most rows the play steps down to find the submenu's row, so a menu without it fails.
 */
const MOST_STEPS = 10;

/**
 * The row of `panel` labeled `label`.
 */
function rowOf(panel: HTMLElement, label: string): HTMLElement {
  const rows = [...panel.querySelectorAll<HTMLElement>(".nui-menu__item")];
  const found = rows.find((row) =>
    row.querySelector(".nui-menu__text")?.textContent?.trim() === label
  );
  return expectDefined(found, `the row ${label}`);
}

/**
 * Moves the pointer onto a row, as a mouse does, which highlights it.
 */
async function pointAt(row: HTMLElement): Promise<void> {
  row.scrollIntoView({ block: "nearest" });
  const box = row.getBoundingClientRect();
  const fields = {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerType: "mouse",
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  row.dispatchEvent(new PointerEvent("pointermove", fields));
  await animationFrames(2);
}

/**
 * Opens the submenu of the row labeled `opener` by the keys, from a menu that has the keyboard,
 * and answers its panel once its first row has the keyboard.
 */
async function openByKeys(opener: string, first: string): Promise<HTMLElement> {
  await waitUntil(
    () => menuPanels().length === 1 && focusedLabel() !== "",
    "the menu open with the keyboard in it",
  );
  for (let step = 0; step < MOST_STEPS && focusedLabel() !== opener; step++) {
    await pressInMenu("ArrowDown");
  }
  expectSameList([focusedLabel()], [opener], "the keyboard on the submenu's row");
  await pressInMenu("ArrowRight");
  await waitUntil(() => menuPanels().length === 2, `the ${opener} submenu open`);
  await waitUntil(() => focusedLabel() === first, `the keyboard on ${first}`);
  await animationFrames(2);
  return expectDefined(menuPanels()[1], `the ${opener} submenu`);
}

/**
 * The submenu of the row labeled `opener` holds `rows`, more than it shows, inside the window:
 * its one tab stop is the row the keys are on as they walk it to its end and back, and the row
 * the pointer moves onto.
 */
export async function scrollingSubmenuKeepsATabStop(
  opener: string,
  rows: readonly string[],
): Promise<void> {
  const first = expectDefined(rows[0], "the submenu's first row");
  const last = expectDefined(rows.at(-1), "the submenu's last row");
  const middle = expectDefined(rows[Math.floor(rows.length / 2)], "a row in the middle");
  const panel = await openByKeys(opener, first);
  expectSameList(rowLabels(panel), rows, `the ${opener} submenu's rows`);
  expectTrue(
    panel.scrollHeight > panel.clientHeight + 1,
    `the submenu scrolls: ${panel.scrollHeight} pixels of rows in ${panel.clientHeight}`,
  );
  for (const each of menuPanels()) expectInsideWindow(each, `the ${opener} submenu open`);
  await expectOneTabStop(panel, first, "the submenu opened by the keys");
  // End goes to the last row, scrolled into sight, and the tab stop goes with it.
  await pressInMenu("End");
  await waitUntil(() => focusedLabel() === last, `the keyboard on ${last}`);
  await expectOneTabStop(panel, last, "the submenu at its end");
  expectTrue(panel.scrollTop > 0, "the submenu scrolled to its last row");
  // The menu's own padding is brought with the last row, so End reaches the bottom.
  await waitUntil(
    () => panel.scrollTop >= panel.scrollHeight - panel.clientHeight - 1,
    "the submenu scrolled to its bottom",
  );
  // The pointer moved onto a row in the middle highlights it, and the tab stop follows.
  await pointAt(rowOf(panel, middle));
  await expectOneTabStop(panel, middle, "the submenu under the pointer");
  // Home goes back to the first row and the top of the scroll.
  await pressInMenu("Home");
  await waitUntil(() => focusedLabel() === first, `the keyboard back on ${first}`);
  await expectOneTabStop(panel, first, "the submenu back at its start");
  await waitUntil(() => panel.scrollTop === 0, "the submenu scrolled back to its top");
}
