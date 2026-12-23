/// <reference lib="dom" />
/**
 * @module
 * The keyboard shortcuts sheet's plays (#185), on the chrome story (chromeStory.tsx): ? on the
 * board opens it docked at the bottom with the board still free above it; "fit" leaves two rows
 * across the tabs; a search with no match says so; macOS words on a Mac; and Escape closes it
 * with the keyboard back where it was.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { canvasRegion, chromeReady } from "./chromePlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, wheelOnCanvas } from "./gestures.ts";
import { expectTypeStyle } from "./typeStyleChecks.ts";

/**
 * The open sheet, or null.
 */
export function sheet(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-shortcuts-sheet]");
}

/**
 * The sheet's search field, or a failed check.
 */
export function searchField(): HTMLInputElement {
  const field = sheet()?.querySelector("input");
  if (!(field instanceof HTMLInputElement)) {
    throw new StoryCheckError("no search field");
  }
  return field;
}

/**
 * The rows the sheet shows, by their ids.
 */
export function rowIds(): string[] {
  return [
    ...(sheet()?.querySelectorAll<HTMLElement>("[data-shortcut-row]") ?? []),
  ]
    .map((row) => row.dataset["shortcutRow"] ?? "");
}

/**
 * Waits until the sheet has stopped sliding, so its box is where it rests.
 */
export async function sheetAtRest(): Promise<void> {
  await waitUntil(
    () => (sheet()?.getAnimations() ?? []).every((each) => each.playState !== "running"),
    "the sheet at rest",
  );
}

/**
 * Presses a key in the sheet, as the person does with the keyboard on its search.
 */
export async function pressInSheet(key: string): Promise<void> {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  await animationFrames(2);
}

/**
 * ? opens the sheet at the bottom with the search focused; the board above it still pans under
 * the wheel; "fit" leaves Zoom to fit and Zoom to selection; Escape closes it.
 */
export async function shortcutsByKey(): Promise<void> {
  await chromeReady();
  canvasRegion().focus();
  await pressKey("?", { shiftKey: true });
  await waitUntil(() => sheet() !== null, "the sheet opened by ?");
  await waitUntil(
    () => document.activeElement === searchField(),
    "the search focused",
  );
  await sheetAtRest();
  const board = canvasRegion().getBoundingClientRect();
  const box = sheet()?.getBoundingClientRect();
  expectTrue(
    box !== undefined && Math.abs(box.bottom - (board.bottom - 8)) < 2,
    "at the bottom",
  );
  // 280 pixels, or 55 percent of the board when that is more (#4001).
  expectTrue(
    box !== undefined && Math.abs(box.height - Math.max(280, board.height * 0.55)) < 2,
    "the sheet's height: 280 pixels or 55 percent of the board",
  );
  // The board above the sheet still pans.
  const before = useBoardStore.getState().camera?.y ?? 0;
  const drawn = canvasRegion().querySelector("canvas");
  if (drawn === null) throw new StoryCheckError("no canvas");
  await wheelOnCanvas(drawn, { x: board.width / 2, y: 120 }, 120);
  await waitUntil(
    () => (useBoardStore.getState().camera?.y ?? 0) !== before,
    "the board panned",
  );
  searchField().focus();
  typeInto(searchField(), "fit");
  await waitUntil(() => rowIds().length === 2, "two rows for fit");
  expectEqual(
    rowIds().join(", "),
    "app.view.fit:Zoom to fit, app.view.fit_selection:Zoom to selection",
  );
  // The first Escape empties the search, the second closes the sheet (4.20.3).
  await pressInSheet("Escape");
  await waitUntil(() => searchField().value === "", "the search emptied by Escape");
  await pressInSheet("Escape");
  await waitUntil(() => sheet() === null, "the sheet closed by the second Escape");
}

/**
 * A search with no match says so in the kit's empty state with its one action, Clear search, and
 * script-shaped text is only text (design specification 4.12 and 4.20.3).
 */
export async function shortcutsNoMatch(): Promise<void> {
  await chromeReady();
  await waitUntil(() => sheet() !== null, "the sheet open");
  typeInto(searchField(), "<img src=x onerror=alert(1)>");
  await waitUntil(
    () => (sheet()?.textContent ?? "").includes("No shortcuts match"),
    "no match",
  );
  expectEqual(sheet()?.querySelector("img"), null, "the search drew no image");
  const state = sheet()?.querySelector("[data-search-no-match='shortcuts']");
  expectTrue((state?.textContent ?? "").includes("Try other words."), "the state says what to do");
  expectTrue(
    [...(state?.querySelectorAll("button") ?? [])].some((button) =>
      (button.textContent ?? "").trim() === "Clear search"
    ),
    "the state offers Clear search",
  );
}

/**
 * The sheet open on its first tab, its keys in the platform's words.
 */
export async function shortcutsOpen(): Promise<void> {
  await chromeReady();
  await waitUntil(
    () => sheet() !== null && rowIds().length > 0,
    "the sheet's rows",
  );
  // A row's title is text-small and its places line text-caption, a step down the ramp (#1183,
  // design specification 4.20.3).
  const row = sheet()?.querySelector("[data-shortcut-row]");
  const [title, caption] = [...(row?.querySelectorAll(".truncate") ?? [])];
  expectTypeStyle(title, "small");
  expectTypeStyle(caption, "caption");
}

/**
 * The sheet searching "undo", its keys in macOS words: ⌘ for Ctrl.
 */
export async function shortcutsOnMac(): Promise<void> {
  await shortcutsOpen();
  typeInto(searchField(), "undo");
  await waitUntil(
    () => rowIds().includes("board.history.undo:Undo"),
    "Undo found",
  );
  const undo = sheet()?.querySelector(
    "[data-shortcut-row='board.history.undo:Undo']",
  );
  await waitUntil(
    () => (undo?.textContent ?? "").includes("⌘"),
    "the key in macOS words",
  );
}

/**
 * The key caps a part draws, one text per cap, in order.
 */
function capsIn(part: Element | null | undefined): string[] {
  return [...(part?.querySelectorAll("kbd.nui-kbd__key") ?? [])].map((cap) =>
    (cap.textContent ?? "").trim()
  );
}

/**
 * The caps the sheet draws for Zoom in: the first chord of its row (the sheet lists every chord
 * of a command, Ctrl + and Ctrl =, and a tooltip or a menu says the first).
 */
async function zoomInCapsInSheet(): Promise<string[]> {
  await shortcutsOpen();
  typeInto(searchField(), "zoom in");
  await waitUntil(
    () => rowIds().some((id) => id.startsWith("app.view.zoom_in")),
    "Zoom in found in the sheet",
  );
  const every = capsIn(sheet()?.querySelector("[data-shortcut-row^='app.view.zoom_in']"));
  const second = every.indexOf("Ctrl", 1);
  return second < 0 ? every : every.slice(0, second);
}

/**
 * The caps of the tooltip the zoom card's Zoom in button shows after the pointer rests on it.
 */
async function zoomInCapsInTooltip(): Promise<string[]> {
  const button = document.querySelector("[data-board-zoom] button[aria-label='Zoom in']");
  if (!(button instanceof HTMLElement)) throw new StoryCheckError("no Zoom in button");
  button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
  await waitUntil(
    () => capsIn(document.querySelector("[data-island-tooltip]")).length > 0,
    "the tooltip's caps",
  );
  const caps = capsIn(document.querySelector("[data-island-tooltip]"));
  button.dispatchEvent(
    new PointerEvent("pointerout", { bubbles: true, relatedTarget: null, pointerType: "mouse" }),
  );
  return caps;
}

/**
 * The caps of the zoom menu's Zoom in row, with the menu opened from the zoom level and left
 * with Escape.
 */
async function zoomInCapsInMenu(): Promise<string[]> {
  const level = document.getElementById("board-zoom-level");
  if (level === null) throw new StoryCheckError("no zoom level");
  level.click();
  await waitUntil(
    () => document.querySelector("[role='menu'][aria-label='Zoom']") !== null,
    "the zoom menu",
  );
  const row = [...document.querySelectorAll<HTMLElement>("[role^='menuitem']")]
    .find((each) => (each.textContent ?? "").trim().startsWith("Zoom in"));
  // The kit's menu writes a row's shortcut as text, one word per key between plus signs
  // ("Ctrl + +"), the same keys as the caps (design 4.5.6; the open question on menus' caps).
  const written = row?.querySelector(".nui-menu__shortcut")?.textContent ?? "";
  const caps = capsIn(row).length > 0 ? capsIn(row) : written.split(" + ").map((key) => key.trim());
  await pressKey("Escape");
  return caps.filter((key) => key !== "");
}

/**
 * One command, three places (design 4.5.6, #1699): Zoom in shows the same caps in the shortcuts
 * sheet, in the tooltip of the zoom card's button and in the zoom menu's row, in that order and
 * with those names.
 */
export async function oneCommandThreePlaces(): Promise<void> {
  const inSheet = await zoomInCapsInSheet();
  expectTrue(inSheet.length >= 2, `the sheet draws a modifier and a key: ${inSheet.join(" ")}`);
  expectEqual(inSheet[0], "Ctrl", "Ctrl first, as every binding writes it");
  const inTooltip = await zoomInCapsInTooltip();
  const inMenu = await zoomInCapsInMenu();
  expectEqual(inTooltip.join(" "), inSheet.join(" "), "the tooltip draws the sheet's caps");
  expectEqual(inMenu.join(" "), inSheet.join(" "), "the menu draws the sheet's caps");
}
