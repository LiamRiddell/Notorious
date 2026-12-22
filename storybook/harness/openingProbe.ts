/// <reference lib="dom" />
/**
 * @module
 * The page-side open of a board (#160, ADR-0265), measured for the performance probe
 * (`canvas.open.page.*`, storybook/scripts/openingProbe.ts). A board opens the way the board
 * controller opens one: the blocks meeting the opening view are put on the canvas at once and the
 * rest follow a slice a frame, nearest first (`BoardScene.loadStaged`, ADR-0253), with a tile for
 * each that waits. The clock starts just before `loadStaged` and the reading is published on
 * `globalThis.notoriousOpenProbe` once the last block is on the board and a frame has drawn it:
 *
 * - `firstFrameMs`: until the scene drew its first frame of the opened board;
 * - `loadedMs`: until the last waiting block was put on the board;
 * - `drawnMs`: until a frame had drawn it;
 * - `longestFrameMs` and `p95FrameMs`: the time between animation frames from the open to then,
 *   so a slice that held the main thread shows.
 *
 * What it leaves out: the core's snapshot, the bridge and the cached preview picture's decode,
 * which are measured elsewhere (`vault.open.10k-blocks`, `canvas.load.preview.read`).
 */
import type { BoardScene, Rect, SceneBlock, SceneConnector, SceneLayer } from "@notorious/canvas";

/**
 * What the probe reads after a board opened.
 */
export interface OpeningReading {
  readonly blocks: number;
  /**
   * How many blocks were on the board in the first frame.
   */
  readonly firstStage: number;
  /**
   * How many waiting blocks the tiles stood for in the first frame, and how many chunks of them
   * were drawn.
   */
  readonly tilesWaiting: number;
  readonly tileChunks: number;
  readonly firstFrameMs: number;
  readonly loadedMs: number;
  readonly drawnMs: number;
  readonly frames: number;
  readonly longestFrameMs: number;
  /**
   * Which frame after the open was the longest, counting the first as 0, so a stall is placed.
   */
  readonly longestAt: number;
  readonly p95FrameMs: number;
}

declare global {
  // The opening probe reads the last board's reading here.
  var notoriousOpenProbe: OpeningReading | undefined;
}

/**
 * The value at a share of the sorted numbers, by the nearest rank; 0 for none.
 */
export function nearestRank(sorted: readonly number[], share: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(
    1,
    Math.ceil(Math.min(1, Math.max(0, share)) * sorted.length),
  );
  return sorted[rank - 1] ?? 0;
}

/**
 * What the clock saw while the board opened.
 */
interface Marks {
  firstFrame: number | null;
  loaded: number | null;
  framesAtLoad: number;
  firstStage: number;
  tilesWaiting: number;
  tileChunks: number;
}

/**
 * Opens a board in the scene as the board controller does and publishes how long it took.
 */
export function openStaged(
  scene: BoardScene,
  board: {
    readonly blocks: readonly SceneBlock[];
    readonly connectors: readonly SceneConnector[];
    readonly layers?: readonly SceneLayer[] | undefined;
  },
  view: Rect,
): void {
  // A reading left by an earlier open is not read for this one.
  globalThis.notoriousOpenProbe = undefined;
  const marks: Marks = {
    firstFrame: null,
    loaded: null,
    framesAtLoad: 0,
    firstStage: 0,
    tilesWaiting: 0,
    tileChunks: 0,
  };
  const gaps: number[] = [];
  const framesBefore = scene.boardFrames;
  // The clock starts at the call: the first stage is put on the board inside it.
  const start = performance.now();
  scene.loadStaged(
    board.blocks,
    board.connectors,
    board.layers ?? [],
    view,
    (loaded, total) => {
      if (loaded >= total && marks.loaded === null) {
        marks.loaded = performance.now() - start;
        marks.framesAtLoad = scene.boardFrames;
      }
    },
  );
  let last = start;
  // Each animation frame after the scene's own (it asked for its frame first) sees what that
  // frame drew: the first frame of the opened board, then the frame that drew the last slice.
  const tick = () => {
    const now = performance.now();
    gaps.push(now - last);
    last = now;
    if (marks.firstFrame === null && scene.boardFrames > framesBefore) {
      marks.firstFrame = now - start;
      marks.firstStage = scene.blocks().length;
      const tiles = scene.waitingTiles;
      marks.tilesWaiting = tiles.blocks;
      marks.tileChunks = tiles.chunks;
    }
    if (marks.loaded !== null && scene.boardFrames > marks.framesAtLoad) {
      publish(board.blocks.length, marks, now - start, gaps);
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Publishes the reading for the probe.
 */
function publish(
  blocks: number,
  marks: Marks,
  drawn: number,
  gaps: readonly number[],
): void {
  const sorted = [...gaps].sort((left, right) => left - right);
  const round = (value: number) => Math.round(value * 100) / 100;
  globalThis.notoriousOpenProbe = {
    blocks,
    firstStage: marks.firstStage,
    tilesWaiting: marks.tilesWaiting,
    tileChunks: marks.tileChunks,
    firstFrameMs: round(marks.firstFrame ?? drawn),
    loadedMs: round(marks.loaded ?? drawn),
    drawnMs: round(drawn),
    frames: gaps.length,
    longestFrameMs: round(sorted.at(-1) ?? 0),
    longestAt: gaps.indexOf(sorted.at(-1) ?? 0),
    p95FrameMs: round(nearestRank(sorted, 0.95)),
  };
}
