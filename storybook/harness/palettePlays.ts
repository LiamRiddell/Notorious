/// <reference lib="dom" />
/**
 * @module
 * The command palette's plays (#493), on the small board: Ctrl+/ opens the palette with the
 * keyboard in its field; typing narrows the list; Enter runs the chosen command and gives the
 * keyboard back; the arrow keys move the choice and wrap; Escape closes it without running
 * anything, as does a press outside it; words nothing matches say so; it is drawn at the kit's
 * sizes (#1211). Keys are dispatched on what has focus, as the browser sends them.
 */
import { MAX_PALETTE_ROWS } from "../../packages/app/src/commandPalette.ts";
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { expectFocusKept } from "./focusKept.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { keyOnFocus } from "./railPlays.ts";
import { expectTypeStyle } from "./typeStyleChecks.ts";

/**
 * The palette's field.
 */
function field(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    "[data-command-palette] input",
  );
  if (input === null) throw new StoryCheckError("no command palette");
  return input;
}

/**
 * The commands the palette lists now, in order.
 */
function listed(): string[] {
  return [...document.querySelectorAll("[data-command-palette] [data-command]")]
    .map((row) => row.getAttribute("data-command") ?? "");
}

/**
 * The command that is chosen now.
 */
function chosen(): string {
  return document.querySelector("[data-command-palette] [aria-selected='true']")
    ?.getAttribute("data-command") ?? "";
}

/**
 * Opens the palette with Ctrl+/ and waits for the keyboard to be in its field.
 */
async function openPalette(): Promise<void> {
  await keyOnFocus("/", { ctrlKey: true });
  await waitUntil(
    () => document.querySelector("[data-command-palette]") !== null,
    "the palette",
  );
  await waitUntil(
    () => document.activeElement === field(),
    "the keyboard in the field",
  );
}

/**
 * Runs `command` as a person does when no menu offers it: opens the palette, types `words` until
 * the command is listed and chosen, presses Enter, and waits for the palette to go.
 */
export async function runFromPalette(words: string, command: string): Promise<void> {
  await openPalette();
  typeInto(field(), words);
  await waitUntil(() => chosen() === command, `${command} chosen after typing ${words}`);
  await keyOnFocus("Enter");
  await waitUntil(closed, "the palette closed");
  await animationFrames(2);
}

/**
 * Whether the palette is gone.
 */
function closed(): boolean {
  return document.querySelector("[data-command-palette]") === null;
}

/**
 * Ctrl+/, a word, Enter: the palette lists commands, narrows to the one typed, runs it and goes,
 * and the board has what the command does.
 */
export async function paletteRunsACommand(): Promise<void> {
  await settledHarness();
  const gridBefore = useBoardStore.getState().gridVisible;
  await openPalette();
  // With nothing typed, the first MAX_PALETTE_ROWS by title: a command late in the alphabet,
  // such as Zoom to fit, is found by typing, as the registry grows.
  const all = listed();
  expectTrue(
    all.length > 5 && all.length <= MAX_PALETTE_ROWS,
    "the commands that can run are listed",
  );
  // A row's title is the kit's body-medium class set at text-small, 14 on 20 at 400, the one size of
  // every list row (kitAmendments.ts, the reference whiteboard's rows), and its help the muted
  // text-caption hint beside it (#1183, #1211).
  expectTypeStyle(
    document.querySelector("[data-command] .nui-command-palette__label"),
    "small",
  );
  expectTypeStyle(document.querySelector("[data-command] .nui-command-palette__hint"), "caption");
  typeInto(field(), "fit");
  await waitUntil(
    () => listed().includes("app.view.fit"),
    "Zoom to fit found by typing fit",
  );
  typeInto(field(), "grid");
  await waitUntil(
    () => listed().length === 1,
    "the list narrowed to the grid command",
  );
  expectEqual(
    listed().join(","),
    "app.view.grid",
    "the one command about the grid",
  );
  expectEqual(chosen(), "app.view.grid", "and it is the chosen one");
  await keyOnFocus("Enter");
  await waitUntil(closed, "the palette closed");
  await animationFrames(2);
  expectTrue(
    useBoardStore.getState().gridVisible !== gridBefore,
    "the grid command ran: the grid changed",
  );
}

/**
 * The arrow keys move the choice and wrap, and Escape closes the palette without running
 * anything.
 */
export async function paletteArrowsAndEscape(): Promise<void> {
  await settledHarness();
  const gridBefore = useBoardStore.getState().gridVisible;
  // The palette opens from a control that holds the keyboard, so there is an opener to return to.
  const opener = expectDefined(
    document.querySelector<HTMLElement>("[data-board-zoom] button") ?? undefined,
    "the zoom card button that holds the keyboard",
  );
  opener.focus();
  await openPalette();
  const rows = listed();
  expectEqual(chosen(), rows[0], "the first command is chosen to start");
  await keyOnFocus("ArrowDown");
  expectEqual(chosen(), rows[1], "Down moves to the second");
  await keyOnFocus("ArrowUp");
  await keyOnFocus("ArrowUp");
  expectEqual(chosen(), rows.at(-1), "Up from the first wraps to the last");
  await keyOnFocus("Escape");
  await waitUntil(closed, "the palette closed");
  expectFocusKept(opener, "the palette", document.querySelector("[data-region]"));
  expectEqual(useBoardStore.getState().gridVisible, gridBefore, "nothing ran");
}

/**
 * Words no command matches say so, and pattern-shaped or markup-shaped text is only text.
 */
export async function paletteNoMatch(): Promise<void> {
  await settledHarness();
  await openPalette();
  for (const query of ["zzzz", ".*", "<img src=x onerror=alert(1)>"]) {
    typeInto(field(), query);
    await waitUntil(
      () => document.querySelector("[data-command-palette-empty]") !== null,
      `no command matches ${query}`,
    );
    expectEqual(listed().length, 0, `no rows for ${query}`);
  }
  expectTrue(
    document.querySelector("[data-command-palette] img") === null,
    "no element made",
  );
  await keyOnFocus("Enter");
  expectTrue(
    !closed(),
    "Enter with nothing chosen runs nothing and keeps the palette open",
  );
  await keyOnFocus("Escape");
  await waitUntil(closed, "the palette closed");
}

/**
 * A token's value in pixels, read from the page's kit variables.
 */
function tokenPixels(name: string): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  const probe = document.createElement("div");
  probe.style.width = value;
  document.body.append(probe);
  const pixels = probe.getBoundingClientRect().width;
  probe.remove();
  if (!(pixels > 0)) throw new StoryCheckError(`no --${name} token on the page`);
  return pixels;
}

/**
 * The palette is drawn at the kit's sizes (#1211): `palette-width` wide (640, or the window less
 * its gutters when that is narrower), every row one line `control-lg` (40) high, padded
 * `row-padding-x` (12) and rounded `radius-lg`, whatever its help says.
 */
export async function paletteKitSizes(): Promise<void> {
  await settledHarness();
  await openPalette();
  const palette = document.querySelector<HTMLElement>("[data-command-palette]");
  if (palette === null) throw new StoryCheckError("no command palette");
  // The palette enters scaled from `scale-menu-enter`; it is measured once the enter has ended.
  await Promise.all(palette.getAnimations({ subtree: true }).map((motion) => motion.finished));
  const width = Math.min(tokenPixels("palette-width"), document.documentElement.clientWidth - 32);
  expectNear(palette.getBoundingClientRect().width, width, 0.5, "the palette's width");
  expectNear(tokenPixels("palette-width"), 640, 0.5, "palette-width");
  const rows = [...document.querySelectorAll<HTMLElement>("[data-command-palette] [data-command]")];
  expectTrue(rows.length > 1, "rows to measure");
  const height = tokenPixels("control-lg");
  const padding = tokenPixels("row-padding-x");
  expectNear(height, 40, 0.5, "control-lg");
  expectNear(padding, 12, 0.5, "row-padding-x");
  for (const row of rows) {
    const name = row.getAttribute("data-command") ?? "";
    const drawn = getComputedStyle(row);
    expectNear(row.getBoundingClientRect().height, height, 0.5, `the height of ${name}`);
    expectEqual(drawn.paddingInlineStart, `${padding}px`, `the start padding of ${name}`);
    expectEqual(drawn.paddingInlineEnd, `${padding}px`, `the end padding of ${name}`);
    // One line: the title and the hint sit side by side on the row's middle.
    const title = row.querySelector(".nui-command-palette__label");
    expectTrue(title instanceof HTMLElement, `a title on ${name}`);
    expectNear(
      title.getBoundingClientRect().height,
      tokenPixels("text-small-line"),
      0.5,
      `one line of ${name}`,
    );
  }
  // The search row is control-xl (48) high.
  const search = palette.querySelector(".nui-command-palette__search");
  expectTrue(search instanceof HTMLElement, "the search row");
  expectNear(
    search.getBoundingClientRect().height,
    tokenPixels("control-xl"),
    0.5,
    "the search row's height",
  );
  // The palette stays open: the story's picture shows it at the kit's sizes (#3242). Closing it is
  // the Arrow keys and Escape story's part.
}

/**
 * A press inside the palette keeps it open and the keyboard in its field; a press on the board
 * around it closes it without running anything, and the keyboard goes back.
 */
export async function palettePressOutside(): Promise<void> {
  await settledHarness();
  const gridBefore = useBoardStore.getState().gridVisible;
  // The opener is a button the play puts in the page and focuses: the keyboard goes back to a
  // named part, where with nothing focused it would go to the board.
  const before = document.createElement("button");
  before.textContent = "Opener";
  document.body.append(before);
  before.focus();
  await openPalette();
  const press = (target: Element) =>
    target.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
    );
  const palette = document.querySelector("[data-command-palette]");
  const backdrop = document.querySelector("[data-command-palette-backdrop]");
  if (palette === null || backdrop === null) throw new StoryCheckError("no command palette");
  press(palette);
  const search = palette.querySelector(".nui-command-palette__search");
  if (search !== null) press(search);
  await animationFrames(2);
  expectTrue(!closed(), "a press inside keeps the palette open");
  press(backdrop);
  await waitUntil(closed, "the palette closed by a press outside");
  expectEqual(useBoardStore.getState().gridVisible, gridBefore, "nothing ran");
  try {
    await waitUntil(() => document.activeElement === before, "the keyboard went back where it was");
  } finally {
    before.remove();
  }
}

/**
 * A command that takes the keyboard into a field keeps it there: Find on the board opens its bar
 * and puts the keyboard in its field in the first moments, while the palette is still leaving, and
 * the palette's closing does not take it back to where it was.
 */
export async function paletteKeepsAFieldItOpened(): Promise<void> {
  // The store's flag outlives a play that stopped with the palette open.
  useAppStore.getState().setCommandBar(false);
  await settledHarness();
  await openPalette();
  typeInto(field(), "find");
  await waitUntil(() => listed().includes("app.find.open"), "Find on the board listed");
  for (let step = 0; step < MAX_PALETTE_ROWS && chosen() !== "app.find.open"; step += 1) {
    await keyOnFocus("ArrowDown");
  }
  expectEqual(chosen(), "app.find.open", "Find on the board is the chosen one");
  await keyOnFocus("Enter");
  await waitUntil(closed, "the palette closed");
  const bar = () => document.querySelector<HTMLInputElement>("[data-find-bar] input");
  await waitUntil(() => bar() !== null && document.activeElement === bar(), "the keyboard in Find");
  // The palette's leaving takes about a beat after the command ran: wait it out, then look again.
  await animationFrames(30);
  expectTrue(
    bar() !== null && document.activeElement === bar(),
    "the keyboard is still in Find's field once the palette is gone",
  );
}
