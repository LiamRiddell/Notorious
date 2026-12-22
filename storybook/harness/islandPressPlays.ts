/// <reference lib="dom" />
/**
 * @module
 * Chrome takes presses only on its visible material (#1789, design philosophy, chrome geometry).
 * The play sweeps a grid of points over the board with the chrome drawn and asks the page what a
 * press at each would land on. A point that lands inside a floating island's region (the rail,
 * who else is here, the zoom card and its minimap) must land on something the island paints: a
 * card, a button, the map. A point beside them must reach the board. The sweep catches the
 * transparent box the kit's zoom control drew beside the minimap, which took every press there.
 */
import { EDGE_ZONE } from "@notorious/canvas";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import { canvasRegion, chromeReady } from "./chromePlays.ts";
import { expectNoPressOnEmptyChrome, ISLAND_REGIONS } from "./pressSweep.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, hoverOnCanvas } from "./gestures.ts";

/**
 * The layout with the minimap closed: the sweep finds no press taken by an island's empty box.
 */
export async function pressesReachTheBoardWithoutTheMap(): Promise<void> {
  await chromeReady();
  useBoardStore.getState().setMinimapVisible(false);
  await waitUntil(() => document.querySelector("[data-board-minimap]") === null, "the map gone");
  await animationFrames(3);
  expectNoPressOnEmptyChrome();
}

/**
 * The minimap open, the sweep finds no press taken by an island's empty box, and a press just
 * beside the minimap, where the zoom control's wrapper used to be, reaches the board.
 */
export async function pressesReachTheBoard(): Promise<void> {
  await chromeReady();
  await waitUntil(
    () => document.querySelector("[data-board-zoom] [data-board-minimap]") !== null,
    "the minimap",
  );
  expectNoPressOnEmptyChrome();
  const board = canvasRegion();
  // The rectangle beside the minimap that the zoom control's wrapper took is the board's.
  const map = document.querySelector("[data-board-zoom] [data-board-minimap]");
  if (map === null) throw new StoryCheckError("no minimap");
  const box = map.getBoundingClientRect();
  const beside = document.elementFromPoint(box.left - 40, box.top + box.height / 2);
  expectTrue(
    beside !== null && board.contains(beside),
    "a press beside the minimap is in the board",
  );
  expectTrue(
    beside?.closest(ISLAND_REGIONS) === null,
    "a press beside the minimap reaches the board, not the zoom control",
  );
}

/**
 * A block's bottom right corner handle placed in the space beside the minimap, where the zoom
 * control's wrapper once took every press, resizes the block: the handle is the board's (#2641).
 * A sticky's handles sit outside it (ADR-0418), so the press is where the scene drew the handle,
 * and the opposite corner stays where it was.
 */
export async function cornerBesideTheMinimapResizes(): Promise<void> {
  await chromeReady();
  await waitUntil(
    () => document.querySelector("[data-board-zoom] [data-board-minimap]") !== null,
    "the minimap",
  );
  const state = await settledHarness();
  const id = "sticky-ask";
  const map = expectDefined(
    document.querySelector("[data-board-zoom] [data-board-minimap]") ?? undefined,
    "the minimap",
  ).getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  // The block's corner goes 40 left of the map, level with its middle, in canvas pixels.
  const target = { x: map.left - canvas.left - 40, y: map.top - canvas.top + map.height / 2 };
  const placed = expectDefined(state.blockBounds(id), id);
  const camera = state.camera();
  state.setCamera({
    zoom: camera.zoom,
    x: camera.x + (placed.x + placed.w - target.x) / camera.zoom,
    y: camera.y + (placed.y + placed.h - target.y) / camera.zoom,
  });
  await animationFrames(4);
  // A press on the block's middle selects it, as a person's does, so its handles are drawn.
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen(id), `${id} on screen`));
  await waitUntil(() => state.selection().join(",") === id, "the block selected");
  await animationFrames(3);
  const handle = handleOnScreen(state, "se");
  const covering = document.elementFromPoint(canvas.left + handle.x, canvas.top + handle.y);
  expectTrue(
    covering !== null && covering.closest(ISLAND_REGIONS) === null,
    "the corner handle is not under the chrome",
  );
  // Pulled outward by 24, the end of the drag stays clear of the edge band that pans the view.
  const end = { x: handle.x + 24, y: handle.y + 24 };
  expectTrue(
    end.x < canvas.width - EDGE_ZONE && end.y < canvas.height - EDGE_ZONE,
    `the drag ends ${EDGE_ZONE} px from the canvas edge or more (${end.x}, ${end.y})`,
  );
  const before = expectDefined(state.block(id), id);
  await hoverOnCanvas(state.canvas, handle);
  await dragOnCanvas(state.canvas, handle, end);
  await waitUntil(() => (state.block(id)?.w ?? 0) > before.w, "the block grown by its corner");
  const after = expectDefined(state.block(id), id);
  expectTrue(after.h > before.h, "the block grown in height too");
  // A resize from the bottom right keeps the top left corner: it did not move.
  expectTrue(
    after.x === before.x && after.y === before.y,
    `the top left corner kept (was ${before.x}, ${before.y}; now ${after.x}, ${after.y})`,
  );
}
