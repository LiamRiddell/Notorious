/// <reference lib="dom" />
/**
 * @module
 * The bar over a mixed selection (#59): a pink and a yellow sticky show their color split and
 * Mixed, and green turns both green in one change; a note and a sticky show only Edit (dimmed,
 * asking for one block), the typeface, the alignment, Align and Lock; a note, a sticky and a
 * frame only Align and Lock.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { closeStylePopover } from "./popoverPlays.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarElement,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * Selects `ids` and waits for the bar over them.
 */
async function selectAndWait(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await waitUntil(toolbarShown, "the toolbar over the selection");
  await toolbarAtRest();
}

/**
 * A pink and a yellow sticky: the color cell shows both, the popover checks neither, and green
 * sets both in one change.
 */
export async function twoColorsGoGreen(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["sticky-pink", "sticky-yellow"]);
  const cell = toolbarControl("style.fill.sticky.custom.style");
  const mark = cell.querySelector<HTMLElement>("[data-swatch-button]");
  expectEqual(
    mark?.dataset["swatchButton"],
    "mixed",
    "the circle split in two colors",
  );
  // Opened with the pointer: the colors with neither checked.
  cell.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
  );
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") !== null,
    "the colors open",
  );
  await animationFrames(2);
  const popup = toolbarElement().querySelector("[data-toolbar-popup]");
  expectTrue(
    popup?.querySelector('[aria-checked="true"]') === null,
    "no color checked",
  );
  // Green sets both, one change.
  const green = popup?.querySelector('[data-swatch="green"]');
  expectTrue(green instanceof HTMLElement, "the Green swatch");
  const from = state.log().length;
  green.click();
  // Closing the popover sets its session as one change (#1708).
  await closeStylePopover();
  await waitUntil(
    () =>
      state.block("sticky-pink")?.style.fill === "green" &&
      state.block("sticky-yellow")?.style.fill === "green",
    "both stickies green",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.style"],
    "one change for both",
  );
}

/**
 * A note and a sticky: Filter (#56), then only the sections both offer, Edit dimmed, and Group
 * (#188); with a frame too, Filter, Align and Lock.
 */
export async function kindsShareSections(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["kind-note", "kind-sticky"]);
  expectSameList(toolbarControls(), [
    "filter.filter",
    "switch-type.switch-type",
    "style.align.textAlign.verticalAlign.style",
    "react.react",
    "layout.align.align",
    "layout.align.layout",
    "group.group",
    "comment.comment",
    "lock.lock",
    "more",
  ], "what a note and a sticky share, in the one order (ADR-0461): Edit is the note's alone");
  expectTrue(
    !toolbarControls().includes("edit.edit"),
    "no Edit cell over a note and a sticky, which have no shared one",
  );
  // With a frame among them, only the sections all three kinds offer stay.
  await selectAndWait(state, ["kind-note", "kind-sticky", "kind-frame"]);
  expectSameList(
    toolbarControls(),
    [
      "filter.filter",
      "react.react",
      "layout.align.align",
      "layout.align.layout",
      "comment.comment",
      "lock.lock",
      "more",
    ],
    "what all three share, in the one order (ADR-0461)",
  );
}
