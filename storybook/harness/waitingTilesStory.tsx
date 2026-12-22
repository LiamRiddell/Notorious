/// <reference lib="dom" />
/**
 * @module
 * The flat tiles a board shows for blocks still waiting to load (#160, ADR-0265): a mixed board
 * of frames, stickies, notes and shapes drawn the way `WaitingTiles` draws them, from the same
 * `tileRuns` and `FRAME_TILE_ALPHA`, in the page's own colors, into a 2D canvas fitted to the
 * stand-in screen. `mode` picks the whole board waiting or only its far half (the near half has
 * loaded and is drawn as blocks, not tiles).
 */
import { type ReactNode, useEffect, useRef } from "react";
import {
  FRAME_TILE_ALPHA,
  pageContrast,
  pageSceneTheme,
  type SceneBlock,
  tileRuns,
} from "@notorious/canvas";
import { mixedGeneratedBoard } from "./mixedBoard.ts";

/**
 * The story's argument: how much of the board still waits.
 */
export interface WaitingTilesStoryArgs {
  readonly mode: "all" | "far-half";
  readonly count?: number;
}

/**
 * The stand-in screen's size.
 */
export const TILES_SCREEN = Object.freeze({ width: 640, height: 384 });

/**
 * The clear margin round the board on the stand-in screen, in pixels.
 */
const TILES_MARGIN = 12;

/**
 * Reads a design token from the page's root.
 */
function readToken(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(token);
}

/**
 * The blocks that wait for a mode: all, or those past the board's middle.
 */
export function waitingBlocks(
  mode: WaitingTilesStoryArgs["mode"],
  blocks: readonly SceneBlock[],
): SceneBlock[] {
  if (mode === "all") return [...blocks];
  const right = Math.max(...blocks.map((block) => block.x + block.w));
  const left = Math.min(...blocks.map((block) => block.x));
  const middle = (left + right) / 2;
  return blocks.filter((block) => block.x >= middle);
}

/**
 * Draws the waiting blocks as tiles, scaled to fit the screen with a margin.
 */
function drawTiles(
  canvas: HTMLCanvasElement,
  blocks: readonly SceneBlock[],
  board: readonly SceneBlock[],
): { readonly tiles: number; readonly scale: number } {
  const context = canvas.getContext("2d");
  if (context === null) return { tiles: 0, scale: 1 };
  // The scale fits the whole board, so the far half sits where it will when the rest loads.
  const right = Math.max(1, ...board.map((block) => block.x + block.w));
  const bottom = Math.max(1, ...board.map((block) => block.y + block.h));
  const scale = Math.min(
    (TILES_SCREEN.width - 2 * TILES_MARGIN) / right,
    (TILES_SCREEN.height - 2 * TILES_MARGIN) / bottom,
  );
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.save();
  context.translate(TILES_MARGIN, TILES_MARGIN);
  context.scale(scale, scale);
  const theme = pageSceneTheme(readToken, pageContrast());
  let drawn = 0;
  const runs = [...tileRuns(blocks, theme).values()];
  for (const frames of [true, false]) {
    for (const run of runs) {
      const first = run[0];
      if (first === undefined || first.frame !== frames) continue;
      context.globalAlpha = frames ? FRAME_TILE_ALPHA : 1;
      context.fillStyle = `#${first.color.toString(16).padStart(6, "0")}`;
      for (const tile of run) {
        context.fillRect(tile.x, tile.y, tile.w, tile.h);
        drawn++;
      }
    }
  }
  context.restore();
  return { tiles: drawn, scale };
}

/**
 * What the story shows: the waiting blocks' tiles on a stand-in screen in the board's color.
 */
export function WaitingTilesStory(props: WaitingTilesStoryArgs): ReactNode {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const { mode, count = 99 } = props;
  useEffect(() => {
    const element = canvas.current;
    if (element === null) return;
    const board = mixedGeneratedBoard(count).blocks;
    const blocks = waitingBlocks(mode, board);
    const drawn = drawTiles(element, blocks, board);
    element.dataset["tiles"] = String(drawn.tiles);
    element.dataset["waiting"] = String(blocks.length);
    // Where the left edge of the waiting blocks falls on the screen, in pixels.
    element.dataset["edge"] = String(
      TILES_MARGIN + Math.min(...blocks.map((block) => block.x)) * drawn.scale,
    );
  }, [mode, count]);
  return (
    <div
      className="relative overflow-hidden bg-background"
      style={{ width: TILES_SCREEN.width, height: TILES_SCREEN.height }}
      data-story-canvas=""
    >
      <canvas
        ref={canvas}
        width={TILES_SCREEN.width}
        height={TILES_SCREEN.height}
        data-waiting-tiles={mode}
        aria-label="The blocks still waiting to load, drawn as plain tiles"
        role="img"
      />
    </div>
  );
}
