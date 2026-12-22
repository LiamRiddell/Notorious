/// <reference lib="dom" />
/**
 * @module
 * The board's keyboard order (#186), on the whole chrome: "Skip to the board" is the window's
 * first Tab stop and puts the keyboard on the board; the board's stop comes after the rail and who
 * is here and before the canvas controls, and no card's own control is a stop of its own; F6 and Shift+F6 go from region to region; and B on the
 * rail gives the keyboard back to the board.
 */
import {
  expectDefined,
  expectEqual,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { useAnnouncementStore } from "../../packages/app/src/announcementStore.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { tokenValue } from "./pressedChecks.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { railButtons, railReady } from "./railPlays.ts";

/**
 * What Tab can reach inside `root`, in the page's order.
 */
function tabbables(root: ParentNode): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>("a[href], button, input, [tabindex]"),
  ].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !(element instanceof HTMLButtonElement && element.disabled),
  );
}

/**
 * The board is one stop: no card's own control (a note's Collapse and More) is a Tab stop of its
 * own (#1244), though the story's board holds notes that draw them.
 */
function cardsAreNoStops(): void {
  const cards = document.querySelector("[data-board-items]");
  expectTrue(
    (cards?.querySelectorAll("button").length ?? 0) > 0,
    "the cards draw controls",
  );
  expectEqual(
    tabbables(expectDefined(cards ?? undefined, "the cards")).length,
    0,
    "no card control in the Tab order",
  );
}

/**
 * The region the keyboard is in now, by its name.
 */
function regionNow(): string {
  return document.activeElement?.closest("[data-region]")?.getAttribute(
    "data-region",
  ) ?? "none";
}

/**
 * Presses a key on whatever has focus, as the browser sends it; answers whether the board took it.
 */
export async function pressOnFocus(
  key: string,
  modifiers: { readonly ctrlKey?: boolean; readonly shiftKey?: boolean } = {},
): Promise<boolean> {
  const target = document.activeElement ?? document.body;
  const fields = {
    key,
    ...modifiers,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  const down = new KeyboardEvent("keydown", fields);
  target.dispatchEvent(down);
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
  return down.defaultPrevented;
}

/**
 * The window's Tab order, which starts with the three skip links in their order: answers it.
 */
function skipLinksComeFirst(skip: HTMLElement): HTMLElement[] {
  const links = expectDefined(
    skip.closest("[data-skip-links]") ?? undefined,
    "the skip links",
  );
  const order = tabbables(
    expectDefined(links.parentElement ?? undefined, "the story's window"),
  );
  expectEqual(order[0], skip, "Skip to the board comes first");
  expectSameList(
    order.slice(0, 3).map((link) => link.textContent),
    ["Skip to the board", "Skip to first block", "Keyboard shortcuts"],
    "the three skip links, in their order",
  );
  return order;
}

/**
 * Skip, the board's place in the order, F6 round the regions, and B back from the rail.
 */
export async function regionsByKeyboard(): Promise<void> {
  await settledHarness();
  await railReady();
  // The skip link is the story window's first stop, and takes the keyboard to the board.
  const skip = expectDefined(
    document.querySelector<HTMLElement>("[data-skip-to-board]") ?? undefined,
    "Skip to the board",
  );
  const order = skipLinksComeFirst(skip);
  skip.click();
  await animationFrames(2);
  expectTrue(
    document.activeElement?.hasAttribute("data-board-focus") === true,
    "on the board",
  );
  expectEqual(
    document.activeElement?.getAttribute("aria-label"),
    "Board: Story",
    "the board's name",
  );
  // The board's stop sits after the rail and before the canvas controls.
  const at = (region: string) =>
    order.findIndex((element) =>
      element.closest("[data-region]")?.getAttribute("data-region") === region
    );
  expectTrue(
    at("tools") < at("board") && at("board") < at("view"),
    "rail, board, controls",
  );
  cardsAreNoStops();
  // F6 goes to the canvas controls, Shift+F6 back to the board and on to the rail.
  await pressKey("F6");
  expectEqual(regionNow(), "view", "F6 from the board");
  await pressKey("F6", { shiftKey: true });
  expectEqual(regionNow(), "board", "Shift+F6 back");
  await pressKey("F6", { shiftKey: true });
  expectTrue(
    ["people", "tools"].includes(regionNow()),
    `Shift+F6 again: ${regionNow()}`,
  );
  // B on the rail gives the keyboard back to the board.
  const slot = expectDefined(railButtons()[1], "a rail slot");
  slot.focus();
  await pressOnFocus("b");
  expectTrue(
    document.activeElement?.hasAttribute("data-board-focus") === true,
    "B returns",
  );
}

/**
 * What the board's live region says now.
 */
function spoken(): string {
  return (document.querySelector("[data-board-announcer]")?.textContent ?? "")
    .trim();
}

/**
 * Whether the live region says `name` as a sentence of its own. The announcer paces what is said to one
 * go out every 500 ms and sends what waited in a gap together, one sentence for each kind of words
 * (boardAnnouncer.ts), so on a busy machine the name of a region can arrive with the selection or the
 * zoom that came in the same gap: "Who is here. Frame, Lisbon trip, selected". Such a text names the
 * region as much as the bare words do, and a check for the whole text failed on those runs while the
 * name was said.
 */
function isSpoken(name: string): boolean {
  return spoken().split(". ").includes(name);
}

/**
 * Waits until the live region says `name` as a sentence of its own. A wait that runs out says what
 * the live region said at the end, so a run that failed shows the words and not the ones it began with.
 */
async function waitUntilSpoken(name: string, what: string): Promise<void> {
  try {
    await waitUntil(() => isSpoken(name), what);
  } catch (error) {
    if (!(error instanceof StoryCheckError)) throw error;
    throw new StoryCheckError(
      `${error.message}, but the live region says ${JSON.stringify(spoken())}`,
    );
  }
}

/**
 * The skip link whose attribute is `attribute`.
 */
function skipLink(attribute: string): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>(`[${attribute}]`) ?? undefined,
    attribute,
  );
}

/**
 * The skip links (#1731): Skip to first block selects the first block in reading order and puts
 * the keyboard on the board, and Keyboard shortcuts opens the sheet.
 */
export async function skipLinksGoWhereTheySay(): Promise<void> {
  await settledHarness();
  await railReady();
  skipLink("data-skip-to-first-block").click();
  await animationFrames(3);
  expectTrue(
    document.activeElement?.hasAttribute("data-board-focus") === true,
    "the keyboard is on the board",
  );
  expectSameList(
    useBoardStore.getState().selection,
    ["frame-trip"],
    "the first block is selected",
  );
  skipLink("data-skip-to-shortcuts").click();
  await waitUntil(
    () => useBoardStore.getState().shortcutsOpen,
    "the shortcuts sheet opens",
  );
}

/**
 * How many times the page has been asked to name a region (or anything else), from the
 * announcement store the live region is fed by: the live region's text reads the same when a name
 * is said twice, the count does not.
 */
function asked(): number {
  return useAnnouncementStore.getState().announcement?.count ?? 0;
}

/**
 * A part of the window, by the region it is in, for the keyboard to go to.
 */
function partOf(region: string): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>(`[data-region="${region}"] button`) ?? undefined,
    `a button of the ${region} region`,
  );
}

/**
 * Every region the keyboard comes into is named once, by the keyboard's moves alone (#1731): a
 * move into the rail says "Tool rail" once, a move inside it and a round trip through a surface
 * drawn outside every region (a flyout, a menu) say nothing, the controls say "Canvas controls",
 * and the board, which names itself, adds nothing.
 */
export async function regionsAreAnnounced(): Promise<void> {
  await settledHarness();
  await railReady();
  // Skipping to the board puts the keyboard on a stop that names itself: nothing is added.
  const start = asked();
  skipLink("data-skip-to-board").click();
  await animationFrames(3);
  expectEqual(asked(), start, "the board names itself, so skipping to it says nothing more");
  // The keyboard into the rail, then along it: one name.
  const rail = railButtons();
  expectDefined(rail[2], "a second rail slot").focus({ focusVisible: true });
  await waitUntilSpoken("Tool rail", "the rail is named");
  const named = asked();
  expectDefined(rail[1], "a first rail slot").focus({ focusVisible: true });
  await animationFrames(4);
  expectEqual(asked(), named, "a move inside the rail says nothing");
  // A flyout or menu draws outside every region: out to it and back to the rail is no move.
  const flyout = document.body.appendChild(document.createElement("button"));
  flyout.focus({ focusVisible: true });
  expectDefined(rail[2], "a rail slot").focus({ focusVisible: true });
  flyout.remove();
  await animationFrames(4);
  expectEqual(asked(), named, "a round trip through a flyout says nothing");
  // The keyboard's move to who is here is named (a pointer's press says nothing: `regionSkips.test.ts`).
  partOf("people").focus({ focusVisible: true });
  await waitUntil(() => asked() > named, "the keyboard's move to who is here is named");
  await waitUntilSpoken("Who is here", "named for the region it entered");

  partOf("view").focus({ focusVisible: true });
  await waitUntilSpoken("Canvas controls", "the controls are named");
}

/**
 * A skip link is out of sight until the keyboard reaches it, then a card at the window's start,
 * whole inside the window and over nothing it cannot be read against (#1731): each of the three,
 * focused in turn, is drawn at a size and inside the window; the last stays focused for the
 * story's picture.
 */
export async function skipLinkShowsOnFocus(): Promise<void> {
  await settledHarness();
  await railReady();
  const attributes = ["data-skip-to-board", "data-skip-to-first-block", "data-skip-to-shortcuts"];
  for (const attribute of attributes) {
    const link = skipLink(attribute);
    const hidden = link.getBoundingClientRect();
    expectTrue(hidden.width <= 1 && hidden.height <= 1, `${attribute} is out of sight at rest`);
    link.focus({ focusVisible: true });
    await animationFrames(2);
    const box = link.getBoundingClientRect();
    expectTrue(box.width > 40 && box.height > 16, `${attribute} is drawn once focused`);
    expectTrue(
      box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      `${attribute} is whole inside the window`,
    );
    // The kit's ring token, drawn inside the card, so it is whole at the window's edge.
    const ring = getComputedStyle(link).boxShadow;
    expectTrue(
      ring.includes(tokenValue("background-color", "selection")) && ring.includes("inset"),
      `${attribute} wears the selection ring inside its card: ${ring}`,
    );
  }
}

/**
 * A toast over the board is the toasts region (#2993): the stack is named a region, whole inside
 * the window, and its action is a stop of its own, so F6 and Tab can both reach it.
 */
export async function toastIsOneRegion(): Promise<void> {
  await settledHarness();
  await railReady();
  await waitUntil(
    () => document.querySelector('[data-region="toasts"] [data-toast-slot]') !== null,
    "the toast is drawn in the toasts region",
  );
  const stack = expectDefined(
    document.querySelector<HTMLElement>('[data-region="toasts"]') ?? undefined,
    "the toast stack",
  );
  const box = stack.getBoundingClientRect();
  expectTrue(box.width > 0 && box.height > 0, "the stack is drawn");
  expectTrue(
    box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    "the stack is whole inside the window",
  );
  expectTrue(tabbables(stack).length > 0, "the toast's action takes the keyboard");
}
