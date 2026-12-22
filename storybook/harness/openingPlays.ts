/// <reference lib="dom" />
/**
 * @module
 * Play steps for a board opening the way the app's first load does (#160, ADR-0253, ADR-0265): the
 * first frame holds only the blocks that meet the view and the tiles stand in for the rest; the
 * rest arrive a slice a frame; and when the last is on, the tiles are gone and every block is on
 * the board. The reading the probe uses is published by `openingProbe.ts`; these steps check its
 * shape, never its speed (the budgets do).
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { waitForHarness } from "./harnessState.ts";
import type { OpeningReading } from "./openingProbe.ts";

/**
 * Waits for the open to be published.
 */
async function reading(): Promise<OpeningReading> {
  await waitUntil(
    () => globalThis.notoriousOpenProbe !== undefined,
    "the open to finish",
  );
  return expectDefined(globalThis.notoriousOpenProbe, "the opening reading");
}

/**
 * A board opens staged: the first frame holds part of it, tiles stand in for the rest while it
 * waits, and the last block's frame is after the first, with every block on the board and no tile
 * left.
 */
export async function openingIsStaged(blocks: number): Promise<void> {
  const state = await waitForHarness(globalThis);
  const read = await reading();
  // The first frame holds part of the board, with tiles standing in for the rest.
  expectEqual(read.blocks, blocks, "the board's blocks");
  expectTrue(
    read.firstStage > 0,
    "the view's blocks are on the board in the first frame",
  );
  expectTrue(
    read.firstStage < blocks,
    `only part of the board in the first frame (${read.firstStage})`,
  );
  expectTrue(read.tilesWaiting > 0, "tiles stand in for the blocks that wait");
  expectTrue(
    read.tileChunks > 0,
    "some chunks of tiles are drawn in the first frames",
  );
  // The timings must run in order: first frame, last block on, last block drawn.
  expectTrue(
    read.firstFrameMs <= read.loadedMs,
    "the first frame is before the last block",
  );
  expectTrue(
    read.loadedMs <= read.drawnMs,
    "the last block is drawn after it is on",
  );
  expectTrue(read.frames >= 2, "the rest followed over more than one frame");
  // When the last block is on, the tiles must be gone and every block present.
  expectEqual(state.sceneBlocks(), blocks, "every block is on the board");
  await waitUntil(() => state.waitingTiles().blocks === 0, "the tiles to go");
  expectEqual(state.waitingTiles().chunks, 0, "no tile is left drawn");
}
