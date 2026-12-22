/// <reference lib="dom" />
/**
 * @module
 * The canvas controls on their own (#133): the app's ZoomCard at the bottom right of an empty
 * board area (drawn with the minimap's tiles as blocks), at a zoom level and with the minimap shown or hidden, drawn by the app's own part.
 * Each press is recorded in CANVAS_CONTROL_CALLS for the plays to read; the minimap's toggle and
 * the zoom steps also change what the story draws, as the board would.
 */
import { type ReactNode, useMemo, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { ZoomCard } from "../../packages/app/src/boardChrome.tsx";
import type { PageCall } from "../../packages/app/src/toolSlots.ts";

/**
 * The canvas controls story's arguments.
 */
export interface CanvasControlsArgs {
  /**
   * The zoom level in percent.
   */
  readonly percent: number;
  /**
   * Whether the minimap shows.
   */
  readonly minimap: boolean;
  /**
   * Whether anything is selected, which the zoom menu's Zoom to selection needs (#137).
   */
  readonly selected?: boolean;
}

/**
 * Every command the controls ran, oldest first.
 */
export const CANVAS_CONTROL_CALLS: PageCall[] = [];

/**
 * A few tiles for the minimap, in percent of its area.
 */
const TILES = Object.freeze([
  { x: 6, y: 10, w: 40, h: 46, tone: "neutral" as const },
  { x: 12, y: 18, w: 10, h: 10, tone: "amber" as const },
  { x: 26, y: 18, w: 10, h: 10, tone: "amber" as const },
  { x: 56, y: 22, w: 30, h: 18, tone: "signal" as const },
  { x: 60, y: 58, w: 14, h: 14, tone: "amber" as const },
]);

/**
 * The view's place on the minimap, in percent.
 */
const VIEWPORT = Object.freeze({ x: 8, y: 12, w: 50, h: 52 });

/**
 * What a minimap tile is drawn in on the board.
 */
const TILE_FILL = Object.freeze({
  neutral: "var(--card)",
  amber: "var(--board-color-light-yellow)",
  signal: "var(--board-color-red)",
});

/**
 * A tile of the minimap drawn on the board itself, where the minimap's viewport says it is, so the
 * picture shows the blocks the minimap shows (#1115).
 */
function BoardTile(props: { readonly tile: (typeof TILES)[number] }): ReactNode {
  const { tile } = props;
  const left = (tile.x - VIEWPORT.x) / VIEWPORT.w * 100;
  const top = (tile.y - VIEWPORT.y) / VIEWPORT.h * 100;
  return (
    <div
      aria-hidden="true"
      data-board-tile=""
      style={{
        position: "absolute",
        left: `${left}%`,
        top: `${top}%`,
        width: `${tile.w / VIEWPORT.w * 100}%`,
        height: `${tile.h / VIEWPORT.h * 100}%`,
        background: TILE_FILL[tile.tone],
        border: "1px solid var(--border)",
        borderRadius: 12,
      }}
    />
  );
}

/**
 * The controls at a level with the minimap shown or hidden, over an empty board area.
 */
export function CanvasControlsStory(args: CanvasControlsArgs): ReactNode {
  // A fresh story starts with nothing run.
  useMemo(() => {
    CANVAS_CONTROL_CALLS.length = 0;
  }, []);
  const [shown, setShown] = useState(args.minimap);
  const run = (call: PageCall) => {
    CANVAS_CONTROL_CALLS.push(call);
    if (call.command !== "app.view.minimap") return;
    const input = call.input;
    const visible = typeof input === "object" && input !== null && "visible" in input
      ? input.visible
      : undefined;
    setShown(typeof visible === "boolean" ? visible : !shown);
  };
  return (
    <div
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-canvas-controls-story=""
    >
      {TILES.map((tile, index) => <BoardTile key={index} tile={tile} />)}
      <div className="absolute right-3 bottom-3 z-[var(--z-float)]" data-board-zoom="">
        <ZoomCard
          percent={args.percent}
          minimap={shown}
          run={run}
          selected={args.selected === true}
          map={
            <Nui.Minimap
              blocks={[...TILES]}
              viewport={VIEWPORT}
              label="Board overview"
            />
          }
        />
      </div>
    </div>
  );
}
