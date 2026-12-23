/// <reference lib="dom" />
/**
 * @module
 * Board link cards whose boards hold stickies of different colors (#4118), the app's own
 * `BoardLinkCard` over a stand-in canvas, in whichever theme the story runs: the cards of a "Release
 * plan" board's three sub boards, each tile in the color of the sticky it stands for, a board with
 * a frame and a note among its stickies, and a board whose summary an older core kept, which has
 * no colors and draws as it always did.
 */
import type { ReactNode } from "react";
import { layoutPreview, type LinkPreview, type SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { expectDefined } from "./assertions.ts";
import { BoardLinkCard } from "../../packages/app/src/blocks/boardLink/card.tsx";

/**
 * A tile of a board's summary: a sticky of `color`, or a block of `tone` with none.
 */
interface Tile {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly tone: string;
  readonly color?: string;
}

/**
 * Stickies in two rows, as the "Search" board of the film holds them: yellow, blue and pink, then
 * green and yellow.
 */
const SEARCH: readonly Tile[] = [
  { x: 0, y: 0, w: 24, h: 40, tone: "amber", color: "light_yellow" },
  { x: 38, y: 0, w: 24, h: 40, tone: "amber", color: "light_blue" },
  { x: 76, y: 0, w: 24, h: 40, tone: "amber", color: "light_pink" },
  { x: 19, y: 60, w: 24, h: 40, tone: "amber", color: "light_green" },
  { x: 57, y: 60, w: 24, h: 40, tone: "amber", color: "yellow" },
];

/**
 * A frame holding a note and stickies of the deeper colors, one of them a custom color.
 */
const MIXED: readonly Tile[] = [
  { x: 0, y: 0, w: 100, h: 100, tone: "blue" },
  { x: 6, y: 10, w: 40, h: 36, tone: "neutral" },
  { x: 54, y: 10, w: 18, h: 30, tone: "amber", color: "orange" },
  { x: 78, y: 10, w: 16, h: 30, tone: "amber", color: "violet" },
  { x: 54, y: 56, w: 18, h: 30, tone: "amber", color: "dark_green" },
  { x: 78, y: 56, w: 16, h: 30, tone: "amber", color: "#12ab9f" },
];

/**
 * The same stickies as a summary kept before tiles had a color: every sticky is the amber tone.
 */
const OLDER: readonly Tile[] = SEARCH.map(({ color: _color, ...tile }) => tile);

/**
 * The cases of the story, by name, with the board each card links to and its tiles.
 */
export const STICKY_CASES = Object.freeze(
  [
    { name: "search", board: "Search", tiles: SEARCH },
    { name: "mixed", board: "Roadmap", tiles: MIXED },
    { name: "older", board: "Import", tiles: OLDER },
  ] as const,
);

/**
 * A preview of `tiles`, laid out as the page lays a board's summary out.
 */
export function previewOf(name: string, tiles: readonly Tile[]): LinkPreview {
  return expectDefined(layoutPreview(name, tiles) ?? undefined, "a preview of the story's tiles");
}

/**
 * A board link card for `board`, showing `preview`.
 */
function card(id: string, board: string, preview: LinkPreview): SceneBlock {
  return {
    id,
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    target: "01JB8QBDGT0000000000000002",
    link: { state: "ok", name: board, project: "Product planning", preview },
  };
}

/**
 * The cards, each in its own case.
 */
export function BoardLinkStickyStory(): ReactNode {
  return (
    <div
      className="flex w-full flex-wrap items-start gap-6 bg-background p-6"
      data-story-canvas=""
    >
      {STICKY_CASES.map((one) => (
        <div key={one.name} data-case={one.name}>
          <BoardLinkCard
            block={card(one.name, one.board, previewOf(one.name, one.tiles))}
            results={[]}
          />
        </div>
      ))}
    </div>
  );
}
