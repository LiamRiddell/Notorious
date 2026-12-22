/// <reference lib="dom" />
/**
 * @module
 * Play steps for setting a block back to its original size from its menu (#78): a shape on the
 * basic shapes board, made larger by its corner, is set back to its default size from its Reset
 * size row as one change, and its menu then shows the row dimmed. A sticky's menu has no such row
 * (its interaction row declares none, ADR-0417 N1), so the play uses the kind that has one.
 */
import { expectDefined, expectEqual, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas, rightClickOnCanvas } from "./gestures.ts";
import { menuOpen, menuPanels, pressInMenu } from "./menuPlays.ts";
import { runsSince } from "./toolbarPlays.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import { insideEdgeBand } from "./kindPlays.ts";

/**
 * The label of the row that sets a shape back to its default size.
 */
const RESET_ROW = "Reset size";

/**
 * The open menu's row labeled `label`.
 */
function menuRow(label: string): HTMLElement {
  const rows = [
    ...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role="menuitem"]') ??
      []),
  ];
  const row = rows.find((element) =>
    element.querySelector(".nui-menu__text")?.textContent?.trim() === label
  );
  return expectDefined(row, `the ${label} row`);
}

/**
 * The shape made larger by its corner goes back to its default 120 by 120 from Reset size, one
 * change; then the row is dimmed, since it is there already.
 */
export async function originalSizeFromTheMenu(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-rectangle";
  // Larger by its bottom right corner, selected alone.
  state.select([id]);
  await waitUntil(
    () => (state.overlay()?.handles.length ?? 0) > 0,
    "the shape's handles",
  );
  const widthBefore = state.block(id)?.w ?? 0;
  // Its bottom right handle, where the scene drew it.
  const corner = handleOnScreen(state, "se");
  // Short of the board's edge band, which would scroll the board for as long as it is held (#1386).
  await dragOnCanvas(
    state.canvas,
    corner,
    insideEdgeBand(state.canvas, {
      x: corner.x + 80,
      y: corner.y + 80,
    }),
    {
      ctrlKey: true,
    },
  );
  await waitUntil(
    () => (state.block(id)?.w ?? 0) > widthBefore + 40,
    "the shape made larger",
  );
  // Reset size from its menu.
  const middle = expectDefined(state.blockOnScreen(id), "the shape's middle");
  await rightClickOnCanvas(state.canvas, middle);
  await waitUntil(menuOpen, "the shape's menu");
  const from = state.log().length;
  menuRow(RESET_ROW).click();
  await waitUntil(
    // The outline's default size, about its middle.
    () => state.block(id)?.w === 120 && state.block(id)?.h === 120,
    "the shape back at its default size",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.original_size"],
    "one change",
  );
  await waitUntil(() => !menuOpen(), "the menu closed");
  // Now it is there already, the row is dimmed.
  await rightClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), "the shape"),
  );
  await waitUntil(menuOpen, "the shape's menu again");
  expectEqual(
    menuRow(RESET_ROW).getAttribute("aria-disabled"),
    "true",
    "dimmed at its original size",
  );
  await pressInMenu("Escape");
}
