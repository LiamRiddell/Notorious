/// <reference lib="dom" />
/**
 * @module
 * The title bar's board part in the chrome stories (ADR-0416, fiveStars 04): Home first with no
 * main menu button, then the board's name alone, left aligned, whose tooltip and accessible name
 * say where the board is; a press on the name opens the board switcher and a double press renames
 * it; Left and Right move between Home, the name and the board menu; and the board menu starts
 * with Open project and Open vault home and ends with the main menu. Presses and keys are
 * dispatched as the browser sends them.
 */
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { animationFrames } from "./gestures.ts";
import { waitUntil } from "./editSteps.ts";
import { CHROME_ASKS } from "./chromeStory.tsx";

/**
 * The element with `id`, or a failed check.
 */
function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new StoryCheckError(`no #${id} on the page`);
  return found;
}

/**
 * Presses a key on the element that has focus, as the browser sends it.
 */
export async function keyOnFocus(key: string, fields: KeyboardEventInit = {}): Promise<void> {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...fields }),
  );
  await animationFrames(2);
}

/**
 * Waits for the board part of the title bar.
 */
async function titleReady(): Promise<void> {
  await waitUntil(
    () => document.getElementById("board-island-path") !== null,
    "the board's name",
  );
  await animationFrames(2);
}

/**
 * The board island: the path from the island's padding, the menu 4 after it, and no Home, no
 * vault or project crumb in the strip; the mark is the navigation button (ADR-0462).
 */
export async function homeAndBoardName(): Promise<void> {
  await titleReady();
  const island = expectDefined(
    document.querySelector<HTMLElement>("[data-measure='board-island']") ?? undefined,
    "the board island",
  ).getBoundingClientRect();
  const name = byId("board-island-path");
  const menu = byId("board-island-menu").getBoundingClientRect();
  expectNear(name.getBoundingClientRect().left - island.left, 4, 1, "the path at the padding");
  expectNear(menu.left - name.getBoundingClientRect().right, 4, 1, "the menu 4 after the path");
  expectNear(island.height, 48, 1, "the island 48 tall");
  expectNear(menu.width, 40, 1, "the menu 40 wide");
  expectTrue(document.getElementById("titlebar-home") === null, "no Home button in the strip");
  expectEqual(byId("titlebar-menu").getAttribute("aria-label"), "Navigation", "the mark");
  expectTrue(document.getElementById("titlebar-path-vault") === null, "no vault crumb");
  expectTrue((name.textContent ?? "").includes("Trip budget"), "the board's name");
  expectTrue((name.textContent ?? "").includes("Japan trip 2027"), "the project before it");
  expectTrue(
    (name.getAttribute("aria-label") ?? "").includes("Japan trip 2027, My vault"),
    "the path says its project and vault",
  );
  expectEqual(getComputedStyle(name).fontSize, "14px", "text-small");
}

/**
 * A press on the name opens the board switcher; a double press renames the board.
 */
export async function nameSwitchesAndRenames(): Promise<void> {
  await titleReady();
  CHROME_ASKS.length = 0;
  byId("board-island-path").click();
  expectEqual(CHROME_ASKS.at(-1), "go to", "the switcher, the Go to panel");
  byId("board-island-path").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await waitUntil(() => CHROME_ASKS.includes("go board"), "a double press renames");
}

/**
 * Left and Right move between the path and the board menu, and stop at the ends.
 */
export async function titleByKeyboard(): Promise<void> {
  await titleReady();
  byId("board-island-path").focus();
  await keyOnFocus("ArrowLeft");
  expectEqual(document.activeElement?.id, "board-island-path", "the start");
  await keyOnFocus("ArrowRight");
  expectEqual(document.activeElement?.id, "board-island-menu", "Right from the path, the menu");
  await keyOnFocus("ArrowRight");
  expectEqual(document.activeElement?.id, "board-island-menu", "the end");
  await keyOnFocus("ArrowLeft");
  expectEqual(document.activeElement?.id, "board-island-path", "back to the path");
}

/**
 * The board menu starts with the board's place and ends with the main menu.
 */
export async function boardMenuNamesThePlace(): Promise<void> {
  await titleReady();
  byId("board-island-menu").click();
  await waitUntil(
    () => document.getElementById("board-island-menu-list") !== null,
    "the board menu",
  );
  const rows = [...byId("board-island-menu-list").querySelectorAll("[role='menuitem']")]
    .map((row) => (row.textContent ?? "").trim());
  expectTrue((rows[0] ?? "").startsWith("Open Japan trip 2027"), `the project first: ${rows[0]}`);
  expectTrue((rows[1] ?? "").startsWith("Open My vault home"), "then the vault");
  expectTrue((rows.at(-1) ?? "").startsWith("Main menu"), "the main menu last");
}
