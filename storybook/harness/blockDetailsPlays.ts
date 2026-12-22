/// <reference lib="dom" />
/**
 * @module
 * Play steps for the Info submenu (#227, ADR-0226): a right-click on a sticky an agent made and a
 * person last edited opens its menu; Info, the last group, opens a submenu that names the maker
 * as `Agent: Scout` and the last editor as `Ana`, each with the time in UTC, and Copy id; a block
 * written before stamps says Unknown; a selection of two says how many of each kind.
 */
import type { Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string): Point {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * The rows of panel `panel` (0 the menu, 1 a submenu open from it): each label with its second
 * line, empty for a row with none.
 */
function rows(panel: number): string[] {
  const items = [
    ...(menuPanels()[panel]?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]',
    ) ?? []),
  ];
  return items.map((item) => {
    const label = item.querySelector(".nui-menu__text")?.textContent?.trim() ??
      "";
    const detail = item.querySelector(".nui-menu__description")?.textContent?.trim() ?? "";
    return detail === "" ? label : `${label} | ${detail}`;
  });
}

/**
 * Opens Info from the menu of the blocks selected after a right-click on `id`.
 */
async function openDetails(state: HarnessState, id: string): Promise<void> {
  if (state.selection().length === 0) state.select([id]);
  await animationFrames(2);
  await rightClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(menuOpen, `the menu of ${id}`);
  const details = [
    ...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role="menuitem"]') ??
      []),
  ]
    .find((item) => item.querySelector(".nui-menu__text")?.textContent?.trim() === "Info");
  expectDefined(details, "the Info row, last in the menu").click();
  await waitUntil(() => menuPanels().length === 2, "the Info submenu open");
  await animationFrames(2);
}

/**
 * A sticky an agent made and a person last edited names both, with the times, and offers Copy id.
 */
export async function detailsNameMakerAndEditor(): Promise<void> {
  const state = await settledHarness();
  await openDetails(state, "info-sticky");
  expectSameList(rows(1), [
    "Created by Agent: Scout | 2026-10-14 09:30 UTC",
    "Last edited by Ana | 2026-10-16 03:13 UTC",
    "Copy id",
  ], "the maker, the last editor and Copy id");
}

/**
 * A block written before stamps says Unknown, with no time.
 */
export async function detailsSayUnknownBeforeStamps(): Promise<void> {
  const state = await settledHarness();
  await openDetails(state, "info-old");
  expectSameList(rows(1), [
    "Created by Unknown | Time unknown",
    "Last edited by Unknown | Time unknown",
    "Copy id",
  ], "nobody known");
}

/**
 * Two blocks selected say how many there are of each kind, and offer Copy ids.
 */
export async function detailsCountKinds(): Promise<void> {
  const state = await settledHarness();
  state.select(["info-sticky", "info-note"]);
  await animationFrames(2);
  await openDetails(state, "info-sticky");
  expectEqual(rows(1).length, 2, "the count line and Copy ids");
  expectSameList(
    rows(1),
    ["2 blocks | Notes 1, Stickies 1", "Copy ids"],
    "a count per kind",
  );
}
