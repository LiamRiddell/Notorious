/// <reference lib="dom" />
/**
 * @module
 * Play steps for the rail's layout (#207, ADR-0256), on the rail story: the + opens the More tools
 * panel 8 pixels right of the rail, 450 wide, a row for every tool, none with an unpin control
 * for Select and Hand; the search field filters the rows; Frame is unpinned from the panel and
 * pinned back, landing last on the rail; a rail button's right-click menu moves it up; and a rail
 * that starts reordered shows its tools in that order. The layout is the story's own, kept in
 * memory.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { railButton, railButtons, railReady } from "./railPlays.ts";

/**
 * The open More tools panel, or null.
 */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-tools-panel]");
}

/**
 * The ids of the rail's tools, top to bottom.
 */
function railOrder(): string[] {
  return railButtons().map((button) => button.dataset["tool"] ?? "");
}

/**
 * The panel's rows, by tool id.
 */
function panelRows(): string[] {
  return [...(panel()?.querySelectorAll<HTMLElement>("[data-tool-row]") ?? [])]
    .map((row) => row.dataset["toolRow"] ?? "");
}

/**
 * The panel's pin toggle for a tool.
 */
function pinToggle(tool: string): HTMLButtonElement {
  const found = panel()?.querySelector<HTMLButtonElement>(
    `[data-pin-toggle="${tool}"]`,
  );
  if (found === null || found === undefined) {
    throw new StoryCheckError(`no pin toggle for ${tool}`);
  }
  return found;
}

/**
 * Waits until the panel's enter has ended, so it is measured at its resting scale and not at the
 * 0.96 it enters at. Only animations that end are waited for, and for at most two seconds.
 */
async function panelHasEntered(open: HTMLElement): Promise<void> {
  const ending = open.getAnimations({ subtree: true })
    .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0))
    .map((animation) => animation.finished);
  const cap = new Promise<void>((resolve) => setTimeout(resolve, 2000));
  // allSettled: an animation that is canceled has ended too.
  await Promise.race([Promise.allSettled(ending), cap]);
}

/**
 * Presses the rail's + and waits for the panel.
 */
async function openPanel(): Promise<HTMLElement> {
  await railReady();
  const more = document.querySelector<HTMLElement>(
    "[data-slot='tool-rail'] [data-more]",
  );
  if (more === null) throw new StoryCheckError("no + on the rail");
  more.click();
  await waitUntil(() => panel() !== null, "the More tools panel");
  const open = panel();
  if (open === null) throw new StoryCheckError("the panel closed again");
  return open;
}

/**
 * Types into the search field as a person does, so React hears it.
 */
function search(text: string): void {
  const field = panel()?.querySelector<HTMLInputElement>(
    "input[type='search']",
  );
  if (field === null || field === undefined) {
    throw new StoryCheckError("no search field");
  }
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The + opens the panel 8 pixels right of the rail, 450 wide, with a row for every tool and no
 * pin toggle for Select and Hand; Close shuts it.
 */
export async function toolsPanelOpens(): Promise<void> {
  const open = await openPanel();
  await panelHasEntered(open);
  const box = open.getBoundingClientRect();
  const rail = document.querySelector("[data-tool-rail]")
    ?.getBoundingClientRect();
  expectEqual(Math.round(box.width), 450, "the panel is 450 wide");
  expectTrue(
    rail !== undefined && Math.abs(box.left - rail.right - 8) <= 1,
    "the panel stands 8 pixels right of the rail",
  );
  expectTrue(
    panelRows().includes("frame") && panelRows().includes("select"),
    "every tool listed",
  );
  expectTrue(
    open.querySelector("[data-pin-toggle='select']") === null,
    "Select and Hand has no unpin control",
  );
  open.querySelector<HTMLElement>("button[aria-label='Close']")?.click();
  await waitUntil(() => panel() === null, "the panel to close");
}

/**
 * Left open for a person to see: the story starts with the panel open, and the + would close it.
 */
export async function toolsPanelLeftOpen(): Promise<void> {
  await railReady();
  await waitUntil(
    () => panel() !== null,
    "the More tools panel, open from the start",
  );
}

/**
 * Typing in the search field keeps only the tools whose name matches; clearing it lists them all.
 */
export async function toolsPanelSearches(): Promise<void> {
  await openPanel();
  const all = panelRows();
  search("fra");
  await waitUntil(() => panelRows().length < all.length, "the rows to filter");
  expectEqual(panelRows().join(","), "frame", "only Frame matches");
  search("zzzz");
  await waitUntil(() => panelRows().length === 0, "no tool matches");
  expectTrue(
    (panel()?.textContent ?? "").includes("No tools match"),
    "the panel says nothing matches",
  );
  search("");
  await waitUntil(
    () => panelRows().length === all.length,
    "every tool listed again",
  );
}

/**
 * Frame unpinned from the panel leaves the rail; pinned back it is the last tool.
 */
export async function unpinsFrameAndPinsItBack(): Promise<void> {
  await openPanel();
  expectTrue(railOrder().includes("frame"), "Frame starts on the rail");
  pinToggle("frame").click();
  await waitUntil(
    () => !railOrder().includes("frame"),
    "Frame to leave the rail",
  );
  expectTrue(panelRows().includes("frame"), "Frame stays in the panel");
  pinToggle("frame").click();
  await waitUntil(() => railOrder().includes("frame"), "Frame to come back");
  expectEqual(
    railOrder().at(-1),
    "frame",
    "a pinned tool goes to the end of the rail",
  );
}

/**
 * A right-click on Frame offers Unpin, Move up and Move down; Move up swaps it with the tool above.
 */
export async function railMenuMovesATool(): Promise<void> {
  await railReady();
  // Open the menu on Frame and check its three rows.
  const before = railOrder();
  const at = before.indexOf("frame");
  expectTrue(at > 1, "Frame has a tool above it other than Select and Hand");
  railButton("frame").dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  await waitUntil(
    () => document.querySelector("[role='menu']") !== null,
    "the rail menu",
  );
  const rows = [
    ...document.querySelectorAll<HTMLElement>(
      "[role='menu'] [role='menuitem']",
    ),
  ];
  expectEqual(
    rows.map((row) => row.textContent?.trim()).join("|"),
    "Unpin|Move up|Move down",
    "the menu's rows",
  );
  // Move up swaps Frame with the tool above it.
  const up = rows.find((row) => row.textContent?.trim() === "Move up");
  up?.click();
  await waitUntil(
    () => railOrder().indexOf("frame") === at - 1,
    "Frame to move up one place",
  );
  await animationFrames(2);
}

/**
 * A rail that starts reordered: Frame second under Select and Hand, and the note unpinned.
 */
export async function reorderedRailShows(): Promise<void> {
  await railReady();
  const order = railOrder();
  expectEqual(order[0], "select", "Select and Hand first");
  expectEqual(order[1], "frame", "Frame second");
  expectTrue(!order.includes("note"), "the unpinned note is off the rail");
}
