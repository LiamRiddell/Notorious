/// <reference lib="dom" />
/**
 * @module
 * The board background's plays (#222, ADR-0254), on the background story (boardBackgroundStory.tsx),
 * run in both themes: the board menu's Board, Background color shows Default and the eleven
 * swatches in the theme on screen with one checked; choosing Dark gray draws the board and its
 * text block in that ground and ink and leaves a note on its own card; Reload opens the board
 * again on the saved background; Ctrl+Z takes it back to the theme's own ground; choosing the
 * background already set adds no undo step.
 */
import { BOARD_BACKGROUNDS } from "@notorious/ui";
import { type GroundLook, groundLook } from "../../packages/app/src/boardBackground.ts";
import { pageTheme } from "../../packages/app/src/screenTheme.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { BACKGROUND_BOARD } from "./boardBackgroundStory.tsx";
import { menuNamed, menuRow, pressWithMouse } from "./chromePlays.ts";
import { pressInMenu } from "./menuPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The board area on the page.
 */
function area(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-board-area]");
  if (found === null) throw new StoryCheckError("no board area on the page");
  return found;
}

/**
 * A `#rrggbb` as the browser reports a color.
 */
function rgb(hex: string): string {
  const part = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return `rgb(${part(1)}, ${part(3)}, ${part(5)})`;
}

/**
 * The color the board area is drawn in.
 */
function groundShown(): string {
  return getComputedStyle(area()).backgroundColor;
}

/**
 * The color of the sample text block's words.
 */
function textShown(): string {
  const text = area().querySelector<HTMLElement>(".nui-text-block");
  if (text === null) throw new StoryCheckError("no text block on the board");
  return getComputedStyle(text).color;
}

/**
 * The sample note's card.
 */
function card(): HTMLElement {
  const found = area().querySelector<HTMLElement>("[data-sample-card]");
  if (found === null) throw new StoryCheckError("no note on the board");
  return found;
}

/**
 * How many panels of the board menu are open: the menu, then each submenu beside it.
 */
function panels(): number {
  return document.querySelectorAll("[role='menu']").length;
}

/**
 * The frames a closing menu is given to leave the page: its exit runs in the kit's slowest menu
 * motion token (about 200 ms), 30 frames at 60 fps.
 */
const EXIT_FRAMES = 30;

/**
 * Presses More on the path and waits for the board menu.
 */
async function openMoreMenu(): Promise<void> {
  await waitUntil(
    () => document.getElementById("board-island-menu") !== null,
    "the path",
  );
  const more = document.getElementById("board-island-menu");
  if (more === null) throw new StoryCheckError("no More button");
  // A choice in a submenu may leave the menu open, as a switch does; a press would then close it.
  // A menu that a choice closed is still in the page while it exits, so a menu seen now is read
  // again once the exit has had its time: gone, it is opened again; still there, it stayed open.
  if (menuNamed("Board menu") !== null) await animationFrames(EXIT_FRAMES);
  if (menuNamed("Board menu") === null) await pressWithMouse(more);
  await waitUntil(() => menuNamed("Board menu") !== null, "the board menu");
}

/**
 * Opens the board menu behind More with Board and Background color open beside it: drawn open
 * the first time, walked to with the pointer after the menu has been closed once.
 */
async function openBackgroundMenu(): Promise<void> {
  await openMoreMenu();
  await animationFrames(2);
  if (panels() < 2) await pressWithMouse(menuRow("Board"));
  await waitUntil(() => panels() >= 2, "the Board submenu");
  if (panels() < 3) await pressWithMouse(menuRow("Background color"));
  await waitUntil(() => panels() >= 3, "the Background color submenu");
}

/**
 * The words of each row of the Background color submenu, the third panel open.
 */
function backgroundRows(): HTMLElement[] {
  const panel = document.querySelectorAll<HTMLElement>("[role='menu']")[2];
  if (panel === undefined) {
    throw new StoryCheckError("no Background color submenu");
  }
  return [...panel.querySelectorAll<HTMLElement>("[role^='menuitem']")];
}

/**
 * The color of the swatch on a row of the submenu.
 */
function swatchOf(row: HTMLElement): string {
  const swatch = row.querySelector<HTMLElement>("span[aria-hidden='true']");
  if (swatch === null) {
    throw new StoryCheckError(`no swatch on "${row.textContent ?? ""}"`);
  }
  return getComputedStyle(swatch).backgroundColor;
}

/**
 * The words of the row that has the keyboard.
 */
function focusedWords(): string {
  const row = document.activeElement?.closest("[role^='menuitem']");
  const label = row?.querySelector(".nui-menu__text") ?? row;
  return (label?.textContent ?? "").trim();
}

/**
 * The submenu lists Default and the eleven, one checked, each with a swatch of its value in the
 * theme on screen.
 */
function checkSwatches(rows: readonly HTMLElement[]): void {
  expectEqual(
    rows.map((row) => (row.textContent ?? "").trim()).join(", "),
    "Default, White, Light gray, Gray, Dark gray, Black, Light yellow, Light orange, " +
      "Light pink, Light violet, Light blue, Light green",
    "Default, then the eleven backgrounds",
  );
  const theme = pageTheme();
  const samples = [["dark_gray", "Dark gray"], ["black", "Black"], [
    "light_blue",
    "Light blue",
  ]] as const;
  for (const [name, label] of samples) {
    const row = rows.find((each) => (each.textContent ?? "").trim() === label);
    if (row === undefined) throw new StoryCheckError(`no ${label} row`);
    const ground = BOARD_BACKGROUNDS[theme][name].ground;
    expectEqual(swatchOf(row), rgb(ground), `${label}'s swatch`);
  }
  expectEqual(rows[0]?.getAttribute("aria-checked"), "true", "Default checked");
  const checked = rows.filter((row) => row.getAttribute("aria-checked") === "true");
  expectEqual(checked.length, 1, "one row checked");
}

/**
 * The menu is walked by keys, as a person without a mouse does it: Right opens Board, Down twice
 * reaches Background color and Right opens it with the keyboard on the checked row. It lists
 * Default and the eleven with a swatch each in the theme on screen, Default checked.
 */
export async function swatchesShow(): Promise<void> {
  await openMoreMenu();
  // The menu opens with the keyboard on its first row: Open project and Open vault home come
  // before Board when the board has a project (design 4.1), so Down reaches Board; Right goes in.
  await waitUntil(() => focusedWords() !== "", "the keyboard in the menu");
  for (let step = 0; step < 2 && focusedWords() !== "Board"; step++) {
    await pressInMenu("ArrowDown");
  }
  expectEqual(focusedWords(), "Board", "the keyboard reaches Board");
  await pressInMenu("ArrowRight");
  await waitUntil(() => focusedWords() === "Rename", "the keyboard on Rename");
  await pressInMenu("ArrowDown");
  await pressInMenu("ArrowDown");
  expectEqual(
    focusedWords(),
    "Background color",
    "two rows down is Background color",
  );
  await pressInMenu("ArrowRight");
  await waitUntil(() => panels() >= 3, "the Background color submenu");
  await waitUntil(
    () => focusedWords() === "Default",
    "the keyboard on the checked Default",
  );
  checkSwatches(backgroundRows());
  // Down to Dark gray and Space chooses it, drawing the board in it.
  for (let step = 0; step < 4; step++) await pressInMenu("ArrowDown");
  expectEqual(focusedWords(), "Dark gray", "four rows down is Dark gray");
  await pressInMenu(" ");
  const look = groundLook("dark_gray", pageTheme());
  if (look === null) throw new StoryCheckError("no Dark gray ground");
  await waitUntil(
    () => groundShown() === rgb(look.ground),
    "the board in Dark gray by key",
  );
}

/**
 * The board, its text block and its grid dots are drawn in `look`, the note on its own card.
 */
function checkDrawnIn(look: GroundLook, noteBefore: string): void {
  expectEqual(
    area().dataset["ground"],
    "dark_gray",
    "the board marked with its ground",
  );
  expectEqual(
    textShown(),
    rgb(look.ink),
    "the text block's words in the ink for the ground",
  );
  expectEqual(
    getComputedStyle(card()).backgroundColor,
    noteBefore,
    "the note keeps its card",
  );
  expectEqual(
    area().style.getPropertyValue("--canvas-dot"),
    look.dot,
    "the grid dots recolor",
  );
  expectEqual(BACKGROUND_BOARD.saved, "dark_gray", "kept with the board");
}

/**
 * Dark gray is chosen: the board, its text block and the grid dots take it, the note keeps its
 * card, a reload keeps it, Ctrl+Z takes it back, and choosing it twice leaves one undo step.
 */
export async function darkGrayReloadsAndUndoes(): Promise<void> {
  const own = groundShown();
  const ownText = textShown();
  const noteBefore = getComputedStyle(card()).backgroundColor;
  await openBackgroundMenu();
  await pressWithMouse(menuRow("Dark gray"));
  const look = groundLook("dark_gray", pageTheme());
  if (look === null) throw new StoryCheckError("no Dark gray ground");
  await waitUntil(
    () => groundShown() === rgb(look.ground),
    "the board drawn in Dark gray",
  );
  checkDrawnIn(look, noteBefore);
  // Choosing the one already set is no change and adds no undo step.
  await openBackgroundMenu();
  await pressWithMouse(menuRow("Dark gray"));
  expectEqual(BACKGROUND_BOARD.undo.length, 1, "one undo step");
  // Opened again, the board reads it from its saved copy.
  const reload = document.getElementById("background-reload");
  if (reload === null) throw new StoryCheckError("no Reload button");
  await pressWithMouse(reload);
  await waitUntil(
    () => document.querySelector("[data-opened='1']") !== null,
    "the board reopened",
  );
  await waitUntil(
    () => groundShown() === rgb(look.ground),
    "Dark gray after the reload",
  );
  // Ctrl+Z takes it back to the theme's own ground and ink.
  dispatchEvent(
    new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
  );
  await waitUntil(
    () => groundShown() === own,
    "the theme's own ground after undo",
  );
  expectEqual(textShown(), ownText, "the theme's own ink after undo");
  expectEqual(area().dataset["ground"], undefined, "no ground mark");
  expectTrue(
    area().style.getPropertyValue("--canvas") === "",
    "no ground property left",
  );
  await animationFrames(1);
}
