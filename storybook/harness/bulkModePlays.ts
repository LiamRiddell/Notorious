/// <reference lib="dom" />
/**
 * @module
 * Play steps for the sticky tool's Bulk mode (#655): the Sticky note flyout ends with Bulk mode,
 * which opens a panel beside the slot with the keyboard in its field; five lines typed say "5
 * stickies", and Done adds five stickies in the color and size chosen (Pink at Medium), in a grid
 * at the middle of the view, all selected, the panel closed. Past 5,000 lines the panel says so
 * and Done stays dimmed; Escape closes it back to the slot, adding nothing.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";

/**
 * The open Bulk mode panel, or null.
 */
function bulkPanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-rail-bulk]");
}

/**
 * Opens the sticky flyout, checks Bulk mode is its last row, and opens it; answers the panel's
 * field once the keyboard is in it.
 */
async function openBulk(): Promise<HTMLTextAreaElement> {
  await railReady();
  railButton(STICKY.kind).click();
  await waitUntil(() => openFlyout() !== null, "the sticky flyout");
  const menu = expectDefined(openFlyout() ?? undefined, "the sticky flyout");
  const items = [...menu.querySelectorAll<HTMLElement>("[data-flyout-item]")];
  const row = expectDefined(items.at(-1), "the flyout's last row");
  expectEqual(row.textContent?.trim(), "Bulk mode", "Bulk mode last");
  row.click();
  await waitUntil(() => bulkPanel() !== null, "the Bulk mode panel");
  const field = expectDefined(
    bulkPanel()?.querySelector("textarea") ?? undefined,
    "the field for ideas",
  );
  await waitUntil(
    () => document.activeElement === field,
    "the keyboard in the field",
  );
  await animationFrames(2);
  return field;
}

/**
 * Types `text` into the field, as the keyboard would.
 */
function typeLines(field: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * What the panel says under the field.
 */
function status(): string {
  return bulkPanel()?.querySelector("[data-bulk-status]")?.textContent
    ?.trim() ?? "";
}

/**
 * The panel's Done button.
 */
function doneButton(): HTMLButtonElement {
  const buttons = [...(bulkPanel()?.querySelectorAll("button") ?? [])];
  return expectDefined(
    buttons.find((button) => button.textContent?.includes("Done")),
    "Done",
  );
}

/**
 * Bulk mode left open for the picture, three ideas typed.
 */
export async function bulkModeOpens(): Promise<void> {
  await settledHarness();
  const field = await openBulk();
  typeLines(field, "Flights\nHotel\nTrain");
  await waitUntil(() => status() === "3 stickies", "the count");
  expectTrue(!doneButton().disabled, "Done ready");
  // Beside the rail, not over it.
  const rail = expectDefined(
    document.querySelector("[data-tool-rail]") ?? undefined,
    "the rail",
  ).getBoundingClientRect();
  const panel = expectDefined(bulkPanel() ?? undefined, "the panel")
    .getBoundingClientRect();
  expectTrue(panel.left >= rail.right, "the panel beside the rail");
}

/**
 * Pink at Medium chosen, five lines and a blank one typed, then Done: five medium pink stickies
 * in one change, all selected, the panel closed. Then 5,001 lines are refused in the panel, and
 * Escape closes it adding nothing.
 */
export async function bulkModeAdds(): Promise<void> {
  const state = await settledHarness();
  // Pink at Medium chosen, then five ideas and a blank line typed and added with Done.
  useBoardStore.getState().chooseVariant(STICKY.kind, "pink-m");
  const before = new Set(state.blocks().map((block) => block.id));
  const field = await openBulk();
  typeLines(field, "Flights\nHotel\n\nTrain\nVisa\nInsurance");
  await waitUntil(() => status() === "5 stickies", "five stickies counted");
  doneButton().click();
  await waitUntil(
    () => state.blocks().length === before.size + 5,
    "five new stickies",
  );
  // A sticky a line, each medium and pink, all selected, and the panel gone.
  const made = state.blocks().filter((block) => !before.has(block.id));
  expectSameList(
    made.map((block) => block.text),
    ["Flights", "Hotel", "Train", "Visa", "Insurance"],
    "a sticky a line",
  );
  for (const block of made) {
    expectSameList(
      [block.kind, block.w, block.h, block.style.fill],
      [STICKY.kind, 300, 300, "pink"],
      `${block.text} is a medium pink sticky`,
    );
  }
  await waitUntil(() => state.selection().length === 5, "all five selected");
  await waitUntil(
    () => bulkPanel() === null && openFlyout() === null,
    "the panel closed",
  );
  await refusesTooMany(state.blocks().length);
}

/**
 * 5,001 lines: the panel says there are too many and Done stays dimmed; Escape closes it back to
 * the slot and nothing is added.
 */
async function refusesTooMany(count: number): Promise<void> {
  const state = await settledHarness();
  const field = await openBulk();
  // One line over the limit of 5,000 cells.
  typeLines(
    field,
    Array.from({ length: 5_001 }, (_, line) => `Idea ${line}`).join("\n"),
  );
  await waitUntil(
    () => status() === "Too many cells to paste as stickies (limit 5,000)",
    "the limit said",
  );
  expectTrue(doneButton().disabled, "Done dimmed past the limit");
  field.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(() => bulkPanel() === null, "Escape closed it");
  expectEqual(
    document.activeElement,
    railButton(STICKY.kind),
    "the keyboard back on the slot",
  );
  expectEqual(state.blocks().length, count, "nothing added");
}
