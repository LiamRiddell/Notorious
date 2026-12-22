/**
 * @module
 * Drives every menu in the built Storybook by keyboard alone, in light and dark, with
 * Playwright (the 0.8.0 goal in docs/releases.md, issue #243). For each button that opens a
 * menu (`aria-haspopup="menu"`) a person can see, in each story, it reloads the story and:
 * reaches the button with Tab, with F6 out of a part of the window that keeps Tab for itself (the
 * board's own stop, where Tab steps between blocks, ADR-0111), with Alt+F10 out of an edit the
 * story left open to the context toolbar over it (#138), and inside a toolbar, which is one Tab stop (WAI-ARIA's toolbar
 * pattern, as the tool rail and the context toolbar are), with Tab to the toolbar and then its
 * arrow along it (Down in a column, Right in a row); closes with Enter a menu the story left
 * open, as a menu button toggles it; opens the menu with Enter, checks focus is
 * on one of the menu's items (after one Arrow Down if the menu waits for it), moves to another
 * item with Arrow Down, and closes the menu with Escape, checking focus is back on the button. A
 * submenu's row inside a menu a story left open is not a button of its own, and a button under
 * `visibility: hidden` is not one a person can see, nor is a button kept out of the Tab order. Every step that fails is listed and
 * the script stops with code 1. `deno task storybook:keyboard` builds Storybook and runs it; a word that does
 * not start with `--` limits it to the stories whose id holds the word, and `--chunk=3/6` to the third of six
 * shares of the stories by a hash of the id (pictureChunks.ts, ADR-0663), which is how the public workflow splits it.
 */
import { STORY_THEMES, type StoryTheme } from "../configuration/theme.ts";
import { serveFolder } from "./staticServer.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";
import { fallbackWhenTimedOut, launchBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import { printLine } from "../../tools/printing.ts";
import { ArgumentError, NotFoundError } from "../../packages/validation/errors.ts";
import { type ChunkSelection, inChunk, parseChunk } from "./pictureChunks.ts";

/**
 * The most Tab presses spent reaching one button; a button further than this is unreachable.
 */
export const MAX_TABS = 80;

/**
 * The most arrow presses spent along a toolbar to reach one of its buttons.
 */
export const MAX_ARROWS = 64;

/**
 * The stories of the kit's parts alone, which the check leaves out.
 */
export const KIT_PARTS = "kit-parts--";

/**
 * Where the built Storybook is.
 */
const BUILD = new URL("../../dist/storybook/static/", import.meta.url);

/**
 * The window every story is driven at.
 */
const VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * One menu button's result: the steps it passed, or the first it failed and why.
 */
export interface MenuReport {
  readonly story: string;
  readonly theme: StoryTheme;
  readonly button: string;
  readonly failure: string | null;
}

/**
 * A script for the page that answers the visible, enabled menu buttons in the story, by their
 * accessible names, and marks each with its index so later scripts find it again.
 */
export const MENU_BUTTONS = `(() => {
  const root = document.querySelector("#storybook-root") ?? document.body;
  // An open modal dialog (the crash screen's details) holds the keyboard until it closes, so
  // only the menu buttons inside it can be reached.
  const modal = [...document.querySelectorAll('[aria-modal="true"]')].find((dialog) =>
    dialog.checkVisibility({ visibilityProperty: true })
  );
  const buttons = [...(modal ?? document).querySelectorAll('[aria-haspopup="menu"]')].filter((element) => {
    const box = element.getBoundingClientRect();
    // A button under visibility: hidden (the context toolbar while nothing is selected) has a
    // box but is neither seen nor focusable. A submenu row sits in a menu already open; arrow
    // keys reach it, never Tab.
    // A button kept out of the Tab order (a switcher row's More, opened with Shift+F10 on its
    // row) has its own key: Tab never reaches it.
    return box.width > 0 && box.height > 0 && !element.disabled &&
      element.checkVisibility({ visibilityProperty: true }) &&
      element.getAttribute("aria-disabled") !== "true" && (root.contains(element) || true) &&
      element.closest('[role="menu"]') === null && element.getAttribute("tabindex") !== "-1";
  });
  buttons.forEach((element, index) => element.setAttribute("data-menu-check", String(index)));
  const names = buttons.map((element) =>
    (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 80)
  );
  // Kept for the focus script, which finds a button a list drew again by its name.
  globalThis.__menuCheckNames = names;
  return names;
})()`;

/**
 * A script for the page that answers where focus is: on the marked button, in an open menu
 * (and on which item), on another control of the button's own toolbar (and the arrow that moves
 * along it), or elsewhere.
 */
export function focusScript(index: number): string {
  // The page answers in one pass: the marked button and its toolbar first, so a focus on a
  // sibling control says which arrow walks to it, then the open menus, the focused item and how
  // many items the newest menu holds.
  return `(() => {
    const active = document.activeElement;
    // Whether the key left the keyboard where the last look found it: the board's own stop
    // keeps Tab to step between blocks (ADR-0111).
    const held = active !== null && globalThis.__menuCheckLast === active;
    globalThis.__menuCheckLast = active;
    let button = document.querySelector('[data-menu-check="${index}"]');
    if (button === null) {
      // A long list draws only the rows near the view (the frames panel's 500 frames), so a row
      // the keyboard scrolled to may be a new element: the menu button of the same name.
      const name = globalThis.__menuCheckNames?.["${index}"];
      button = [...document.querySelectorAll('[aria-haspopup="menu"]')].find((element) =>
        (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 80) === name
      ) ?? null;
      button?.setAttribute("data-menu-check", "${index}");
    }
    const toolbar = button?.closest?.('[role="toolbar"]') ?? null;
    const onToolbar = toolbar !== null && active !== button && toolbar.contains(active);
    const vertical = toolbar?.getAttribute("aria-orientation") === "vertical";
    // A row written right to left runs from the right, so its next control is to the left.
    const mirrored = toolbar !== null && getComputedStyle(toolbar).direction === "rtl";
    const menus = [...document.querySelectorAll('[role="menu"]')].filter((menu) => {
      const box = menu.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    });
    const item = active?.closest?.('[role^="menuitem"]');
    return {
      onButton: active?.getAttribute?.("data-menu-check") === "${index}",
      expanded: button?.getAttribute?.("aria-expanded") === "true",
      menus: menus.length,
      inMenu: item !== null && item !== undefined && menus.some((menu) => menu.contains(item)),
      item: item ? (item.textContent ?? "").trim().slice(0, 80) + "#" +
        [...item.parentElement.children].indexOf(item) : null,
      // The rows of the menu the keyboard is in, or of the newest menu: another part's menu a
      // story left open (the zoom menu) is not the one being walked.
      items: menus.length > 0
        ? (menus.find((menu) => item && menu.contains(item)) ?? menus[menus.length - 1])
          .querySelectorAll('[role^="menuitem"]:not([aria-disabled="true"])').length
        : 0,
      along: onToolbar ? (vertical ? "ArrowDown" : mirrored ? "ArrowLeft" : "ArrowRight") : null,
      held,
      editing: active?.isContentEditable === true,
      region: active?.closest?.("[data-region]")?.getAttribute("data-region") ?? null,
      buttonRegion: button?.closest?.("[data-region]")?.getAttribute("data-region") ?? null,
    };
  })()`;
}

/**
 * Where focus is, as the page answers it.
 */
export interface FocusState {
  readonly onButton: boolean;
  /**
   * Whether the marked button says its menu is open.
   */
  readonly expanded: boolean;
  /**
   * How many menus are open on the page, the button's own and any other a story left open.
   */
  readonly menus: number;
  readonly inMenu: boolean;
  readonly item: string | null;
  readonly items: number;
  /**
   * The arrow that moves along the button's toolbar while focus is on another of its controls
   * (Down in a column, Right in a row, Left in a row written right to left), or null when focus
   * is not in that toolbar.
   */
  readonly along: "ArrowDown" | "ArrowRight" | "ArrowLeft" | null;
  /**
   * Whether the last key left the keyboard on the element it was already on, as the board's own
   * stop does with Tab, which steps between its blocks there (ADR-0111).
   */
  readonly held: boolean;
  /**
   * The part of the window focus is in (its `data-region`), or null outside any.
   */
  readonly region: string | null;
  /**
   * The part of the window the marked button is in, or null outside any.
   */
  readonly buttonRegion: string | null;
  /**
   * Whether the keyboard is in an edit (text being typed on the board), where Tab is the edit's.
   */
  readonly editing: boolean;
}

/**
 * The keys the check presses to go on through the window.
 */
export type ReachKey = "Tab" | "F6" | "Alt+F10" | "Escape";

/**
 * The key a person presses next to go on through the window, after `last`. In an edit, where Tab
 * is the edit's (#205), Alt+F10 moves to the context toolbar over it (#138), and Escape leaves an
 * edit that Alt+F10 did not move out of. Elsewhere it is Tab; F6 once Tab stays where it was,
 * since a part of the window that keeps Tab for itself (the board's own stop, where Tab steps
 * between blocks, ADR-0111) is left with F6 (#186); and Escape once F6 stays too, which ends a
 * mode that keeps both (the eyedropper, whose Tab cycles the loupe's format).
 */
export function nextReachKey(
  state: Pick<FocusState, "held" | "editing">,
  last: ReachKey = "Tab",
): ReachKey {
  if (state.editing) return state.held ? "Escape" : "Alt+F10";
  if (!state.held) return "Tab";
  if (last === "Tab") return "F6";
  return last === "F6" ? "Escape" : "Tab";
}

/**
 * Presses a key, or a chord written as Playwright writes one ("Alt+F10"), as a person does: each
 * key down in order, up in the reverse order, then two frames for the page to answer.
 */
async function press(page: PlaywrightPage, key: string): Promise<void> {
  const keys = key.split("+");
  for (const part of keys) await page.keyboard.down(part);
  for (const part of keys.reverse()) await page.keyboard.up(part);
  await page.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  );
}

/**
 * Reaches the marked button by keyboard: Tab, F6 out of a part of the window that keeps Tab for
 * itself, Alt+F10 out of an edit the story left open, and once the keyboard lands in the button's
 * own toolbar, that toolbar's arrow along it. Answers null when it got there, else why it did not.
 */
async function reach(
  page: PlaywrightPage,
  index: number,
): Promise<string | null> {
  // A first look, before any key, says where the story left the keyboard.
  let key = nextReachKey({
    ...await page.evaluate<FocusState>(focusScript(index)),
    held: false,
  });
  for (let presses = 0; presses < MAX_TABS; presses += 1) {
    await press(page, key);
    const state = await page.evaluate<FocusState>(focusScript(index));
    if (state.onButton) return null;
    key = nextReachKey(state, key);
    // F6 goes to the next part of the window (the canvas controls are a part of their own), so a
    // button Tab has not reached by the time it has made a lap is looked for by F6 to its part,
    // then Tab in it.
    if (presses >= TABS_BEFORE_PARTS && state.buttonRegion !== null) {
      if (state.region !== state.buttonRegion) key = "F6";
    }
    if (state.along !== null) return await arrowTo(page, index, state.along);
  }
  return `Tab never reaches it in ${MAX_TABS} presses`;
}

/**
 * The arrow that walks a toolbar the other way: a toolbar that stops at its end (the title
 * bar's path) is walked back from there.
 */
export function backArrow(arrow: string): string {
  const back: Readonly<Record<string, string>> = {
    ArrowRight: "ArrowLeft",
    ArrowLeft: "ArrowRight",
    ArrowDown: "ArrowUp",
    ArrowUp: "ArrowDown",
  };
  return Object.hasOwn(back, arrow) ? back[arrow] ?? arrow : arrow;
}

/**
 * Moves along the button's toolbar with `arrow` until the button has focus, turning back once
 * an arrow leaves the keyboard where it was (the toolbar's end, when it does not wrap); answers
 * null when it got there, else why it did not.
 */
async function arrowTo(
  page: PlaywrightPage,
  index: number,
  arrow: string,
): Promise<string | null> {
  let key = arrow;
  for (let presses = 0; presses < MAX_ARROWS; presses += 1) {
    await press(page, key);
    const state = await page.evaluate<FocusState>(focusScript(index));
    if (state.onButton) return null;
    if (state.held) key = backArrow(key);
  }
  return `Tab reaches its toolbar, but ${arrow} never reaches it in ${MAX_ARROWS} presses`;
}

/**
 * How many presses Tab alone gets before F6 steps from part to part of the window.
 */
const TABS_BEFORE_PARTS = 40;

/**
 * The longest a menu is given to finish leaving after it is closed, in milliseconds: a menu fades
 * out (every surface that appears has an exit) and stays on the page, open to a reading, until it
 * has.
 */
const CLOSE_WAIT_MS = 2_000;

/**
 * Where focus is once the menu has had time to leave: read every two frames until the button no
 * longer says it is open and no more menus are open than before, or until `CLOSE_WAIT_MS` has
 * passed, and answers the last reading, so a slow machine is no reason to fail a menu that closes.
 */
async function closedWithin(
  page: PlaywrightPage,
  index: number,
  open: number,
): Promise<FocusState> {
  const start = performance.now();
  let state = await page.evaluate<FocusState>(focusScript(index));
  while ((state.expanded || state.menus > open) && performance.now() - start < CLOSE_WAIT_MS) {
    await page.evaluate(
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    state = await page.evaluate<FocusState>(focusScript(index));
  }
  return state;
}

/**
 * Opens, moves through and closes one menu by keyboard; answers the first step that failed.
 */
export async function driveMenu(
  page: PlaywrightPage,
  index: number,
): Promise<string | null> {
  const unreached = await reach(page, index);
  if (unreached !== null) return unreached;
  // A menu the story left open (a flyout at rest) closes on Enter, as a menu button toggles it;
  // the next Enter is the one that opens it from the keyboard.
  if ((await page.evaluate<FocusState>(focusScript(index))).expanded) {
    await press(page, "Enter");
    const closed = await page.evaluate<FocusState>(focusScript(index));
    if (closed.expanded) {
      return "Enter does not close the menu the story left open";
    }
  }
  // A menu of another part the story left open (an edit's slash menu) may stay open throughout,
  // or close as this one opens (a sibling flyout): the button's own menu is open once the button
  // says so, or once one more menu is open than before Enter.
  const open = (await page.evaluate<FocusState>(focusScript(index))).menus;
  await press(page, "Enter");
  let state = await page.evaluate<FocusState>(focusScript(index));
  if (!state.expanded && state.menus <= open) return "Enter does not open its menu";
  // Some menus take focus on their first item only once an arrow key is pressed.
  if (!state.inMenu) {
    await press(page, "ArrowDown");
    state = await page.evaluate<FocusState>(focusScript(index));
    if (!state.inMenu) return "focus does not move into the open menu";
  }
  if (state.items > 1) {
    const before = state.item;
    await press(page, "ArrowDown");
    state = await page.evaluate<FocusState>(focusScript(index));
    if (!state.inMenu || state.item === before) {
      return "Arrow Down does not move to another item";
    }
  }
  await press(page, "Escape");
  state = await closedWithin(page, index, open);
  if (state.expanded || state.menus > open) return "Escape does not close the menu";
  if (!state.onButton) {
    return "focus does not return to the button after Escape";
  }
  return null;
}

/**
 * Drives every menu button of one story in one theme.
 */
async function checkStory(
  page: PlaywrightPage,
  url: string,
  story: string,
  theme: StoryTheme,
): Promise<MenuReport[]> {
  const phase = await openStory(page, url).catch((error: unknown) =>
    fallbackWhenTimedOut(error, "timed out")
  );
  if (!storyPassed(phase)) {
    return [{ story, theme, button: "", failure: `story ${phase}` }];
  }
  const buttons = await page.evaluate<string[]>(MENU_BUTTONS);
  const reports: MenuReport[] = [];
  for (const [index, button] of buttons.entries()) {
    // Each menu starts from a fresh story, so one menu's state never leaks into the next.
    if (index > 0) {
      await openStory(page, url);
      await page.evaluate(MENU_BUTTONS);
    }
    reports.push({
      story,
      theme,
      button,
      failure: await driveMenu(page, index),
    });
  }
  return reports;
}

/**
 * Drives every menu in every story, in both themes, and answers a report per menu button.
 */
export async function checkMenus(
  headless = true,
  only?: string,
  chunk?: ChunkSelection,
): Promise<MenuReport[]> {
  const index: unknown = JSON.parse(
    await Deno.readTextFile(new URL("index.json", BUILD)),
  );
  // A kit part alone draws a More button whose menu the app draws, so only stories where the
  // app draws its menus are driven.
  const named = storyIds(index).filter((id) =>
    !id.startsWith(KIT_PARTS) && (only === undefined || id.includes(only))
  );
  const ids = chunk === undefined ? named : inChunk(named, chunk);
  if (ids.length === 0) {
    throw new NotFoundError({ message: "the Storybook build lists no stories to check" });
  }
  // One page per theme, reused for every story, the way the screenshots are taken.
  const server = serveFolder(BUILD);
  const browser = await launchBrowser(headless);
  try {
    const reports: MenuReport[] = [];
    for (const theme of STORY_THEMES) {
      const context = await browser.newContext({
        viewport: VIEWPORT,
        colorScheme: theme,
      });
      const page = await context.newPage();
      for (const id of ids) {
        const started = performance.now();
        reports.push(
          ...await checkStory(page, storyUrl(server.url, id, theme), id, theme),
        );
        printLine(`  ${id} (${theme}) driven in ${Math.round(performance.now() - started)} ms`);
      }
      await context.close();
    }
    return reports;
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * One line of the report for a menu button.
 */
export function menuLine(report: MenuReport): string {
  const where = `${report.story} (${report.theme})${
    report.button === "" ? "" : `, ${report.button}`
  }`;
  return report.failure === null ? `${where}: passes` : `${where}: FAILS, ${report.failure}`;
}

/**
 * The chunk the command line asks for (`--chunk=3/6`), or undefined; a chunk that is not one is refused.
 */
export function chunkOfArguments(args: readonly string[]): ChunkSelection | undefined {
  const given = args.find((arg) => arg.startsWith("--chunk="));
  if (given === undefined) return undefined;
  const parsed = parseChunk(given.slice("--chunk=".length));
  if (typeof parsed === "string") throw new ArgumentError({ message: parsed });
  return parsed;
}

if (import.meta.main) {
  const only = Deno.args.find((arg) => !arg.startsWith("--"));
  const reports = await checkMenus(
    !Deno.args.includes("--headed"),
    only,
    chunkOfArguments(Deno.args),
  );
  for (const report of reports) printLine(menuLine(report));
  const failed = reports.filter((report) => report.failure !== null);
  printLine(
    `${reports.length} menus driven by keyboard, ${failed.length} failed`,
  );
  Deno.exit(failed.length === 0 && reports.length > 0 ? 0 : 1);
}
