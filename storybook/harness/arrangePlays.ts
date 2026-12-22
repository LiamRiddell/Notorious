/// <reference lib="dom" />
/**
 * @module
 * Play steps for arranging (#187, #191): three stickies overlap, back, middle and front. Page Up
 * on the middle one brings it to the front, so the scene draws it last, the kit's cards put it
 * last, and a click on the corner all three cover takes it; Bring to front is then dimmed in the
 * Arrange submenu, and Send backward there puts it back under the front one, which one Ctrl+Z
 * undoes. An arrange that moves nothing says so.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";

const BACK = "sticky-back";
const MIDDLE = "sticky-middle";
const FRONT = "sticky-front";

/**
 * The corner all three stickies cover, and a point only the middle one covers, on the board.
 */
const CORNER: Point = { x: 190, y: 180 };
const MIDDLE_ONLY: Point = { x: 250, y: 120 };

/**
 * The ids of the kit's cards in the order the page lays them out, the last drawn over the rest.
 */
function cardOrder(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-block]")]
    .map((card) => card.dataset["block"] ?? "")
    .filter((id) => id === BACK || id === MIDDLE || id === FRONT);
}

/**
 * A board point on the screen now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * The menu row labeled `label` in panel `panel` (0 the menu, 1 a submenu open from it).
 */
function menuRow(label: string, panel: number): HTMLElement {
  const rows = [
    ...(menuPanels()[panel]?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]',
    ) ?? []),
  ];
  const row = rows.find((element) =>
    element.querySelector(".nui-menu__text")?.textContent?.trim() === label
  );
  return expectDefined(row, `the ${label} row`);
}

/**
 * Waits until the board draws the stickies in `order` (the lowest first), in the scene and in the
 * kit's cards, and checks a click on the corner they all cover takes the top one.
 */
async function expectStacked(
  state: HarnessState,
  order: readonly string[],
): Promise<void> {
  await waitUntil(
    () => state.drawOrder().join() === order.join(),
    `the scene drawing ${order.join(", ")}`,
  );
  await waitUntil(
    () => cardOrder().join() === order.join(),
    "the kit's cards in that order",
  );
  await clickOnCanvas(state.canvas, onScreen(state, CORNER));
  await animationFrames(2);
  expectSameList(
    state.selection(),
    [expectDefined(order.at(-1), "the top")],
    "the top one hit",
  );
}

/**
 * Page Up brings the middle sticky to the front; the menu's Send backward puts it under the front
 * one; Ctrl+Z takes that back.
 */
export async function arrangeByKeyAndMenu(): Promise<void> {
  const state = await settledHarness();
  expectTrue(state.kitCardsDrawn(), "the kit's cards drawn at this zoom");
  await expectStacked(state, [BACK, MIDDLE, FRONT]);
  // The middle one, selected, to the front by its key.
  state.select([MIDDLE]);
  await animationFrames(2);
  await pressKey("PageUp");
  await expectStacked(state, [BACK, FRONT, MIDDLE]);
  // Its menu: Arrange, where Bring to front is dimmed now and Send backward is not.
  await rightClickOnCanvas(state.canvas, onScreen(state, MIDDLE_ONLY));
  await waitUntil(menuOpen, "the menu of the middle sticky");
  expectSameList(
    state.selection(),
    [MIDDLE],
    "the right-clicked sticky selected",
  );
  menuRow("Arrange", 0).click();
  await waitUntil(() => menuPanels().length === 2, "the Arrange submenu open");
  expectEqual(
    menuRow("Bring to front", 1).getAttribute("aria-disabled"),
    "true",
    "front dimmed",
  );
  menuRow("Send backward", 1).click();
  await expectStacked(state, [BACK, MIDDLE, FRONT]);
  await waitUntil(() => !menuOpen(), "the menu closed");
  // One Ctrl+Z takes the step back.
  await pressKey("z", { ctrlKey: true });
  await expectStacked(state, [BACK, FRONT, MIDDLE]);
}

/**
 * Page Up on the sticky at the front moves nothing, and the status line says so; Ctrl+] steps the
 * back one forward, above the next one that overlaps it.
 */
export async function arrangeNothingAndAStep(): Promise<void> {
  const state = await settledHarness();
  state.select([FRONT]);
  await animationFrames(2);
  const before = state.log().length;
  await pressKey("PageUp");
  await waitUntil(
    () =>
      state.log().slice(before).some((entry) =>
        entry.kind === "say" && entry.message === "Already at the front"
      ),
    "the status line saying it is already at the front",
  );
  expectSameList(state.drawOrder(), [BACK, MIDDLE, FRONT], "nothing moved");
  state.select([BACK]);
  await animationFrames(2);
  await pressKey("]", { ctrlKey: true });
  await expectStacked(state, [MIDDLE, BACK, FRONT]);
}
