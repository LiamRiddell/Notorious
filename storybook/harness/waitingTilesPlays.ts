/// <reference lib="dom" />
/**
 * @module
 * Play steps for the tiles of blocks still waiting to load (#160): a tile is drawn for every
 * waiting block that can be drawn, in an opaque color for a card, nothing is drawn where no block
 * waits, and the far half of the board alone draws only the far half.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The tiles' canvas, once drawn.
 */
async function tilesCanvas(
  mode: "all" | "far-half",
): Promise<HTMLCanvasElement> {
  await waitUntil(
    () =>
      document.querySelector(`[data-waiting-tiles="${mode}"]`)?.hasAttribute(
        "data-tiles",
      ) === true,
    "the tiles",
  );
  return expectDefined(
    document.querySelector<HTMLCanvasElement>(
      `[data-waiting-tiles="${mode}"]`,
    ) ?? undefined,
    "the tiles",
  );
}

/**
 * Whether the pixel at (x, y) is drawn, by its alpha.
 */
function drawnAt(canvas: HTMLCanvasElement, x: number, y: number): boolean {
  const pixel = canvas.getContext("2d")?.getImageData(x, y, 1, 1).data;
  return pixel !== undefined && (pixel[3] ?? 0) > 0;
}

/**
 * How many pixels of the canvas are drawn in the columns from `from` to `to`, sampled every 4.
 */
function drawnIn(canvas: HTMLCanvasElement, from: number, to: number): number {
  const context = canvas.getContext("2d");
  if (context === null) return 0;
  const { data } = context.getImageData(from, 0, to - from, canvas.height);
  let drawn = 0;
  for (let at = 3; at < data.length; at += 16) if ((data[at] ?? 0) > 0) drawn++;
  return drawn;
}

/**
 * Every waiting block that can be drawn has a tile, and the margin is clear.
 */
export async function everyWaitingBlockHasATile(): Promise<void> {
  const canvas = await tilesCanvas("all");
  const tiles = Number(canvas.dataset["tiles"]);
  const waiting = Number(canvas.dataset["waiting"]);
  expectEqual(tiles, waiting, "a tile for each waiting block");
  expectTrue(waiting >= 90, "a board of a hundred blocks waits");
  expectEqual(drawnAt(canvas, 2, 2), false, "the margin is not drawn over");
  expectTrue(
    drawnIn(canvas, 12, canvas.width - 12) > 200,
    "the board is drawn as tiles",
  );
}

/**
 * Only the far half waits: the near half of the screen is left for the blocks themselves.
 */
export async function onlyTheFarHalfWaits(): Promise<void> {
  const canvas = await tilesCanvas("far-half");
  const waiting = Number(canvas.dataset["waiting"]);
  expectEqual(
    Number(canvas.dataset["tiles"]),
    waiting,
    "a tile for each waiting block",
  );
  // The waiting blocks start at `edge`; to the left of it the blocks have loaded.
  const edge = Math.floor(Number(canvas.dataset["edge"]));
  expectTrue(
    edge > 40 && edge < canvas.width - 40,
    `the edge is on the screen (${edge})`,
  );
  expectEqual(
    drawnIn(canvas, 0, edge - 2),
    0,
    "nothing is drawn where blocks have loaded",
  );
  expectTrue(drawnIn(canvas, edge, canvas.width) > 50, "the far half is drawn");
}
