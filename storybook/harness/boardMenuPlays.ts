/// <reference lib="dom" />
/**
 * @module
 * The board menu's plays (#148), on the chrome story (chromeStory.tsx): each submenu drawn open
 * with its rows in the reference whiteboard's order and a dimmed row saying why; the Grid submenu's
 * rows running their view commands; and the menu walked by keys, as a person without a mouse does:
 * Shift F10 on the path opens it, the arrows reach View, Right opens it, Space turns the minimap
 * off and keeps the menu open, and Escape closes it with the keyboard back on More.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import {
  byId,
  canvasRegion,
  chromeReady,
  menuNamed,
  menuRow,
  pressWithMouse,
} from "./chromePlays.ts";
import { CHROME_ASKS } from "./chromeStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectPanelsInsideWindow } from "./menuEdgePlays.ts";
import { pressInMenu } from "./menuPlays.ts";

/**
 * The words of each row in the open menu's panel at `depth` (0 is the menu itself), a separator
 * left out.
 */
function panelRows(depth: number): string[] {
  const panels = [...document.querySelectorAll<HTMLElement>("[role='menu']")];
  const panel = panels[depth];
  if (panel === undefined) return [];
  return [...panel.querySelectorAll<HTMLElement>(":scope [role^='menuitem']")]
    .filter((row) => row.closest("[role='menu']") === panel)
    .map((row) => row.querySelector(".nui-menu__text")?.textContent?.trim() ?? "");
}

/**
 * The row that has the keyboard, by its words.
 */
function focusedRow(): string {
  const row = document.activeElement?.closest("[role^='menuitem']");
  return row?.querySelector(".nui-menu__text")?.textContent?.trim() ?? "";
}

/**
 * Waits for the board menu, with `submenu` drawn open beside it, and checks its rows.
 */
async function submenuShows(
  submenu: string,
  rows: readonly string[],
): Promise<void> {
  await chromeReady();
  await pressWithMouse(byId("board-island-menu"));
  await waitUntil(() => menuNamed("Board menu") !== null, "the board menu");
  await waitUntil(() => panelRows(1).length > 0, `the ${submenu} submenu`);
  expectEqual(
    panelRows(0).join(", "),
    BOARD_MENU_ROWS,
    "the submenus in the reference whiteboard's order, after Open project and Open vault home (design 4.1)",
  );
  expectEqual(
    panelRows(1).join(", "),
    rows.join(", "),
    `the ${submenu} submenu's rows`,
  );
}

/**
 * The Board submenu: History lit with nothing written under it, Board details asking the chrome for
 * the details panel, then History opening the board's side panel on it (#3999).
 */
export async function boardSubmenuShows(): Promise<void> {
  await submenuShows("Board", [
    "Rename",
    "Duplicate board",
    "Background color",
    "Export as",
    "History",
    "Board details",
    "Show in File Explorer",
    "Delete board",
  ]);
  expectEqual(menuRow("History").getAttribute("aria-disabled"), null, "History is lit");
  expectEqual(menuRow("History").textContent?.trim(), "History", "and needs no words");
  // Pressing Board details asks the chrome to show the details panel.
  await pressWithMouse(menuRow("Board details"));
  await waitUntil(
    () => CHROME_ASKS.includes("details"),
    "Board details asked for",
  );
  // The submenus drawn open are the first opening's, so the second one opens Board itself.
  await waitUntil(() => menuNamed("Board menu") === null, "the menu closed by the choice");
  await pressWithMouse(byId("board-island-menu"));
  await waitUntil(() => menuNamed("Board menu") !== null, "the board menu again");
  await pressWithMouse(menuRow("Board"));
  await waitUntil(() => panelRows(1).includes("History"), "the Board submenu again");
  await pressWithMouse(menuRow("History"));
  await waitUntil(
    () => useBoardStore.getState().sidePanel === "history",
    "the side panel open on History",
  );
  // The store outlives the story, so the panel is closed for the next one and for the picture.
  useBoardStore.getState().setSidePanel(null);
}

/**
 * The Edit submenu: Undo and Redo dimmed on a board with nothing done yet.
 */
export async function editSubmenuShows(): Promise<void> {
  await submenuShows("Edit", [
    "Undo",
    "Redo",
    "Cut",
    "Copy",
    "Paste",
    "Duplicate",
    "Select all",
    "Select inverse",
  ]);
  expectEqual(
    menuRow("Undo").getAttribute("aria-disabled"),
    "true",
    "nothing to undo",
  );
}

/**
 * The Preferences submenu: Theme and Mouse or trackpad (each opens its choices), then the switches,
 * Check spelling (#212), Connect blocks brought close (#508) and Smart drawing (#168) last.
 */
export async function preferencesSubmenuShows(): Promise<void> {
  // Every row in its order, then the switches that start off or on.
  await submenuShows("Preferences", [
    "Theme",
    "Mouse or trackpad",
    "Align objects",
    "Snap to grid",
    "Let others bring me to them",
    "Show the toolbar on select",
    "Check spelling",
    "Connect blocks brought close",
    "Smart drawing",
  ]);
  // The submenu is wider than the menu it opens from: it opens on the side with room, whole (#1110).
  await animationFrames(2);
  expectPanelsInsideWindow("the Preferences submenu");
  // The panel fits the kit's menu height, so it does not scroll and needs no tab stop (ADR-0274).
  const panel = document.querySelectorAll<HTMLElement>("[role='menu']")[1];
  expectTrue(
    panel !== undefined && panel.scrollHeight <= panel.clientHeight,
    "Preferences does not scroll",
  );
  expectEqual(
    menuRow("Align objects").getAttribute("aria-checked"),
    "true",
    "on by default",
  );
  expectEqual(
    menuRow("Check spelling").getAttribute("aria-checked"),
    "true",
    "spelling on",
  );
  expectEqual(
    menuRow("Connect blocks brought close").getAttribute("aria-checked"),
    "false",
    "joining off by default (#508)",
  );
  expectEqual(
    menuRow("Smart drawing").getAttribute("aria-checked"),
    "false",
    "smart drawing off by default (#168)",
  );
}

/**
 * The Help submenu: Keyboard shortcuts with F1, which opens the shortcuts.
 */
export async function helpSubmenuShows(): Promise<void> {
  await submenuShows("Help", ["Keyboard shortcuts"]);
  expectTrue(
    (menuRow("Keyboard shortcuts").textContent ?? "").includes("F1"),
    "its key, F1",
  );
}

/**
 * The menu with View and Grid open: Dot grid checked; the Minimap switch hides the minimap and
 * keeps the menu open; None hides the grid and closes the menu, with More focused again.
 */
export async function boardMenuRuns(): Promise<void> {
  await chromeReady();
  const more = byId("board-island-menu");
  await pressWithMouse(more);
  await waitUntil(() => menuNamed("Board menu") !== null, "the board menu");
  expectEqual(
    more.getAttribute("aria-expanded"),
    "true",
    "More says its menu is open",
  );
  expectEqual(
    menuRow("Dot grid").getAttribute("aria-checked"),
    "true",
    "the dot grid shows",
  );
  expectEqual(
    panelRows(1).join(", "),
    "Grid, Minimap, Layers, Comments, Comments panel, Frames, Collaborators’ cursors, Present, Timer, Zoom",
    "the View submenu",
  );
  // The Minimap switch hides the minimap and leaves the menu open.
  await pressWithMouse(menuRow("Minimap"));
  await waitUntil(
    () => !useBoardStore.getState().minimapVisible,
    "the minimap hidden",
  );
  // The map leaves over one beat; the card has no button for it.
  await waitUntil(
    () => document.querySelector("[data-board-minimap]") === null,
    "the minimap gone from the board",
  );
  expectTrue(menuNamed("Board menu") !== null, "a switch keeps the menu open");
  // A choice (None) hides the grid and closes the menu.
  await pressWithMouse(menuRow("None"));
  await waitUntil(
    () => !useBoardStore.getState().gridVisible,
    "the grid hidden",
  );
  await waitUntil(
    () => menuNamed("Board menu") === null,
    "the menu closed by the choice",
  );
  expectEqual(
    canvasRegion().dataset["grid"],
    "hidden",
    "the board drawn without its grid",
  );
  expectEqual(CHROME_ASKS.length, 0, "nothing asked of the vault or the core");
}

/**
 * The rows of the board menu, as the chrome story draws them: Open project and Open vault home
 * first, then the reference whiteboard's submenus, then Main menu.
 */
const BOARD_MENU_ROWS =
  "Open Japan trip 2027, Open My vault home, Board, Edit, View, Preferences, Help, Main menu";

/**
 * Shift F10 on the board's name opens the menu on its first row, Open project; Down twice reaches
 * Board and twice more View.
 */
async function openOnViewByKeys(): Promise<void> {
  // Shift F10 on the board's name, as on any part of the path.
  const name = byId("board-island-path");
  name.focus();
  name.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "F10",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(
    () => menuNamed("Board menu") !== null,
    "the board menu from Shift F10",
  );
  await waitUntil(
    () => focusedRow().startsWith("Open "),
    "the keyboard on the first row, Open project",
  );
  await pressInMenu("ArrowDown");
  await pressInMenu("ArrowDown");
  expectEqual(focusedRow(), "Board", "two rows down is Board");
  await pressInMenu("ArrowDown");
  await pressInMenu("ArrowDown");
  expectEqual(focusedRow(), "View", "two rows down from Board is View");
}

/**
 * The menu by keys: Shift F10 on the board's name opens it on Open project; Down twice reaches
 * Board, twice more View, and Right opens it; Down reaches Minimap and Space turns it off, the
 * menu staying open; Escape closes the submenu, Escape again the menu, and More has the keyboard.
 */
export async function boardMenuByKeys(): Promise<void> {
  await chromeReady();
  await openOnViewByKeys();
  await pressInMenu("ArrowRight");
  await waitUntil(() => panelRows(1).length > 0, "the View submenu");
  await waitUntil(() => focusedRow() === "Grid", "the keyboard on Grid");
  await pressInMenu("ArrowDown");
  expectEqual(focusedRow(), "Minimap");
  // Space turns the switch off and leaves the menu open, the keyboard where it was.
  const before = useBoardStore.getState().minimapVisible;
  await pressInMenu(" ");
  await waitUntil(
    () => useBoardStore.getState().minimapVisible !== before,
    "the minimap off",
  );
  expectTrue(
    menuNamed("Board menu") !== null,
    "Space on a switch keeps the menu open",
  );
  await animationFrames(2);
  expectEqual(
    focusedRow(),
    "Minimap",
    `the keyboard still on Minimap (${document.activeElement?.tagName ?? ""})`,
  );
  // Escape leaves one level at a time: the submenu, then the menu, then More has the keyboard.
  await pressInMenu("Escape");
  await waitUntil(() => panelRows(1).length === 0, "the View submenu closed");
  await waitUntil(() => focusedRow() === "View", "the keyboard back on View");
  await pressInMenu("Escape");
  await waitUntil(
    () => menuNamed("Board menu") === null,
    "the menu closed by Escape",
  );
  await animationFrames(2);
  if (document.activeElement?.id !== "board-island-menu") {
    throw new StoryCheckError(
      `the keyboard is on ${document.activeElement?.id ?? "nothing"}`,
    );
  }
}
