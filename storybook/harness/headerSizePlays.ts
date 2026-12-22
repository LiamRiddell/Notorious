/// <reference lib="dom" />
/**
 * @module
 * The block header's size at 25%, 34%, 36%, 100% and 400% (design specification 3.11 checks 1 and
 * 2, #3151): for one block of any kind that has a header, selected so a header shown only on
 * selection or hover is drawn, the pill is 32 pixels high with its type 14 pixels, its start edge
 * is the block's within a pixel, and its bottom edge is 8 pixels above the block, at each zoom with
 * the block's corner at the same place on the screen, and it is the same size at every zoom with
 * one layout across the swap (`expectHeldReadings`).
 */
import { GROUP } from "@notorious/model/blocks";
import { expectDefined, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { expectHeldReadings, HELD_SIZE_ZOOMS, readElement, type SizeReading } from "./heldSize.ts";

/**
 * The zooms the header is measured at: 25%, 100% and 400%, and 34% and 36% either side of the swap
 * between a block's card and its placeholder (#3151). Read from the smallest up, so the play ends on the
 * 400% camera its pictures hold (#3701).
 */
const ZOOMS: readonly number[] = [...HELD_SIZE_ZOOMS].sort((smaller, larger) => smaller - larger);

/**
 * Where the block's corner is put on the screen, in canvas pixels: clear of the board's edges and
 * of the chrome.
 */
const CORNER = { x: 240, y: 160 };

/**
 * Block `id`'s header measures 32 pixels high with a 14 pixel title, starts where the block starts
 * and ends 8 pixels above it, at 25%, 100% and 400%, every time with the block selected.
 */
export async function headerSizeAtThreeZooms(id: string): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), id);
  state.select([id]);
  const readings: SizeReading[] = [];
  const titled: number[] = [];
  for (const zoom of ZOOMS) {
    // The block's corner at one place on screen whatever the zoom.
    state.setCamera({ x: block.x - CORNER.x / zoom, y: block.y - CORNER.y / zoom, zoom });
    await animationFrames(6);
    const element = document.querySelector(
      `[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`,
    );
    const pill = expectDefined(
      element instanceof HTMLElement ? element : undefined,
      `the header of ${id} at ${zoom * 100}%`,
    );
    const box = pill.getBoundingClientRect();
    const canvas = state.canvas.getBoundingClientRect();
    const at = `${id} at ${zoom * 100}%`;
    expectNear(box.height, 32, 0.5, `the header's height, ${at}`);
    expectNear(box.left - canvas.left, CORNER.x, 1, `the header's start on the block's, ${at}`);
    expectNear(box.bottom - canvas.top, CORNER.y - 8, 1, `8 pixels above the block, ${at}`);
    expectTrue(getComputedStyle(pill).fontSize === "14px", `the title's size, ${at}`);
    // The pill's width follows its title, which the header shows from the level of detail up (109
    // px at 100% and 400%, the icon alone at 25%), so the held rule reads its height, the side the
    // design fixes, and the widths of the zooms that show the title are held to each other.
    const reading = readElement(pill, zoom);
    readings.push({ ...reading, width: reading.height });
    if (zoom >= 1) titled.push(reading.width);
  }
  expectHeldReadings(`the header of ${id}`, readings);
  expectNear(Math.max(...titled), Math.min(...titled), 1, `the titled header's width, ${id}`);
}

/**
 * Three stickies grouped with Ctrl+G, then the new group's header, which shows while the group is
 * selected, measured at 25%, 100% and 400% as any block's is.
 */
export async function groupHeaderAtThreeZooms(): Promise<void> {
  const state = await settledHarness();
  state.select(["sticky-a", "sticky-b", "sticky-c"]);
  await animationFrames(2);
  await pressKey("g", { ctrlKey: true });
  await waitUntil(() => state.blocks().some((block) => block.kind === GROUP.kind), "the new group");
  const group = expectDefined(
    state.blocks().find((block) => block.kind === GROUP.kind),
    "the group",
  );
  await headerSizeAtThreeZooms(group.id);
}
