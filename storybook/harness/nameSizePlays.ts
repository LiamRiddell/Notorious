/// <reference lib="dom" />
/**
 * @module
 * A block's name at 25%, 34%, 36%, 100% and 400% (#3691, part of #3151): for one block with a
 * header, selected so the header is drawn, the title the name layer draws (`data-header-title`)
 * is read with its block's corner at the same place on the screen at each zoom and passed to
 * `expectHeldName`: the same height and type size wherever it is drawn, the same width at 100%
 * and 400%, and drawn on both sides of the 35% swap or neither.
 */
import { expectDefined } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import { HELD_SIZE_ZOOMS } from "./heldSize.ts";
import { expectHeldName, type NameReading } from "./nameSize.ts";

/**
 * Where the block's corner is put on the screen, in canvas pixels, clear of the board's edges.
 */
const CORNER = { x: 240, y: 160 };

/**
 * Reads the title of block `id`'s header at one zoom: not drawn when the header shows its icon
 * alone, or when it hides the title.
 */
function readName(id: string, zoom: number): NameReading {
  const title = document.querySelector(
    `[data-name-of="${CSS.escape(id)}"] [data-header-title="true"]`,
  );
  if (!(title instanceof HTMLElement) || getComputedStyle(title).display === "none") {
    return { zoom, shown: false, width: 0, height: 0, fontSize: "" };
  }
  const box = title.getBoundingClientRect();
  return {
    zoom,
    shown: box.width > 0 && box.height > 0,
    width: Math.round(box.width * 100) / 100,
    height: Math.round(box.height * 100) / 100,
    fontSize: getComputedStyle(title).fontSize,
  };
}

/**
 * Block `id`'s name holds its height and type size at every zoom it is drawn, its width at 100%
 * and 400%, and its drawing across the swap.
 */
export async function nameSizeAtFiveZooms(id: string): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), id);
  state.select([id]);
  const readings: NameReading[] = [];
  for (const zoom of HELD_SIZE_ZOOMS) {
    state.setCamera({ x: block.x - CORNER.x / zoom, y: block.y - CORNER.y / zoom, zoom });
    await animationFrames(6);
    readings.push(readName(id, zoom));
  }
  expectHeldName(`the name of ${id}`, readings);
}
