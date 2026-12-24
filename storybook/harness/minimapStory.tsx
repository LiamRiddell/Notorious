/// <reference lib="dom" />
/**
 * @module
 * The board's minimap on its own (#141): the app's BoardMinimap at the bottom right of a board
 * area 1280 by 800, reading a board of a given number of blocks (frames holding stickies, notes
 * and shapes in rows), with the board store's camera as the view. The plays move the camera and
 * read where the map draws its ring.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import type { MinimapBlock } from "@notorious/canvas";
import { FRAME, NOTE, TEXT } from "@notorious/model/blocks";
import { STROKE } from "@notorious/plugin-drawings/model";
import { SHAPE } from "@notorious/plugin-shapes/model";
import { BoardMinimap, type MinimapSource } from "../../packages/app/src/boardMinimap.tsx";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";

/**
 * The minimap story's arguments.
 */
export interface MinimapStoryArgs {
  /**
   * How many blocks the board holds.
   */
  readonly blocks: number;
  /**
   * Whether the first frame's sticky is circled with the pen and a block of text sits under its
   * note (#4115): the two blocks the map draws as light outlines over the others.
   */
  readonly annotated?: boolean;
}

/**
 * The camera the story opens at: 50%, looking at the board's top left corner.
 */
export const MINIMAP_STORY_CAMERA = Object.freeze({
  x: -200,
  y: -200,
  zoom: 0.5,
});

/**
 * Blocks in rows of frames, each holding a sticky, a note and a shape, `count` in all.
 */
export function minimapBoard(count: number): MinimapBlock[] {
  const blocks: MinimapBlock[] = [];
  const perRow = Math.max(4, Math.round(Math.sqrt(count / 4)));
  for (let group = 0; blocks.length < count; group++) {
    const x = (group % perRow) * 1000;
    const y = Math.floor(group / perRow) * 800;
    const parts: MinimapBlock[] = [
      { kind: FRAME.kind, x, y, w: 900, h: 700, style: {} },
      { kind: STICKY.kind, x: x + 40, y: y + 60, w: 220, h: 220, style: {} },
      { kind: NOTE.kind, x: x + 320, y: y + 60, w: 520, h: 300, style: {} },
      {
        kind: SHAPE.kind,
        x: x + 40,
        y: y + 400,
        w: 300,
        h: 200,
        style: { fill: "blue" },
      },
    ];
    for (const part of parts) if (blocks.length < count) blocks.push(part);
  }
  return blocks;
}

/**
 * The pen circle round the first sticky and a block of text under the first note, which the map
 * must show without hiding the sticky or the note (#4115).
 */
export const ANNOTATIONS: readonly MinimapBlock[] = Object.freeze([
  { kind: STROKE.kind, x: -20, y: 20, w: 300, h: 300, style: {} },
  { kind: TEXT.kind, x: 320, y: 400, w: 400, h: 60, style: {} },
]);

/**
 * The minimap over an empty board area, reading `blocks` blocks.
 */
export function MinimapStory(args: MinimapStoryArgs): ReactNode {
  const surface = useRef<HTMLDivElement>(null);
  const source = useMemo((): MinimapSource => {
    const board = [
      ...minimapBoard(args.blocks),
      ...(args.annotated === true ? ANNOTATIONS : []),
    ];
    return { drawnBlocks: () => board };
  }, [args.blocks, args.annotated]);
  useLayoutEffect(() => {
    useBoardStore.getState().setCamera(MINIMAP_STORY_CAMERA);
  }, []);
  return (
    <div
      ref={surface}
      className="relative overflow-hidden"
      style={{ width: 1280, height: 800, background: "var(--canvas)" }}
      data-minimap-story=""
    >
      <div className="absolute right-3 bottom-3 z-[var(--z-float)]">
        <BoardMinimap source={source} surface={surface} revision={0} />
      </div>
    </div>
  );
}
