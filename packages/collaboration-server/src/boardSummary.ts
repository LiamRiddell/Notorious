/**
 * @module
 * A board's summary for the vault home's board cards: how many notes and blocks it holds,
 * when it was last edited ("6 notes, edited 2 hours ago") and its top-level blocks as tiles.
 * The board worker works it out from the board's actor a moment after its committed changes
 * settle, whoever made them (summaryWatcher.ts), so a board an agent edits while the person
 * never opens it still shows how it stands (docs/architecture/core.md, "Derived data follows
 * the board").
 */
import { type Block, blockDefinition, FRAME, NOTE } from "@notorious/model";
import { DEFAULT_STICKY_COLOR, isHexColor, isStickyColor } from "@notorious/model/blocks";
import {
  BOARD_SUMMARY,
  type BoardSummaryView,
  MAX_TILES,
  pulse,
  SUMMARY_TILE,
  TILE_TONES,
} from "@notorious/protocol";
import type { InferReadonly } from "@notorious/validation";

/**
 * What a board holds, as its card shows it: the shared `BOARD_SUMMARY` model in
 * `@notorious/protocol`, which the core sends the page as it is.
 */
export type BoardSummary = BoardSummaryView;

/**
 * One block on a card's miniature: where it sits in percent, and its color.
 */
export type SummaryTile = InferReadonly<typeof SUMMARY_TILE>;

/**
 * A tile's color.
 */
export type TileTone = (typeof TILE_TONES)[keyof typeof TILE_TONES];

export { MAX_TILES, TILE_TONES };

/**
 * The summary of a board's blocks, edited at `editedAt`.
 */
export function summarize(blocks: Iterable<Block>, editedAt: string | null): BoardSummary {
  let count = 0;
  let notes = 0;
  const top: Block[] = [];
  for (const block of blocks) {
    // Reading 10,000 blocks takes seconds on a busy machine, so each one pulses (#1436).
    pulse();
    count++;
    // The card says "6 notes" only when every block is a note, so the kind is named here on purpose.
    if (block.kind === NOTE.kind) notes++;
    if (block.parent === null) top.push(block);
  }
  return { blocks: count, notes, editedAt, tiles: tilesOf(top) };
}

/**
 * Blocks as tiles in percent of the area they cover, the largest first, at most MAX_TILES.
 */
export function tilesOf(blocks: readonly Block[]): SummaryTile[] {
  const shown = [...blocks].sort((first, second) => second.w * second.h - first.w * first.h)
    .slice(0, MAX_TILES);
  if (shown.length === 0) return [];
  const left = Math.min(...shown.map((block) => block.x));
  const top = Math.min(...shown.map((block) => block.y));
  const width = Math.max(1, Math.max(...shown.map((block) => block.x + block.w)) - left);
  const height = Math.max(1, Math.max(...shown.map((block) => block.y + block.h)) - top);
  // Rounded to a tenth of a percent, which is finer than a card can show.
  const percent = (value: number, of: number) => Math.round((value / of) * 1_000) / 10;
  return shown.map((block) => {
    const tile = {
      x: percent(block.x - left, width),
      y: percent(block.y - top, height),
      w: percent(block.w, width),
      h: percent(block.h, height),
      tone: toneOf(block.kind),
    };
    const color = colorOf(block);
    return color === undefined ? tile : { ...tile, color };
  });
}

/**
 * A sticky's own color for its tile: the name of the sticky color it is on (light yellow, the
 * color a new sticky takes, when it stores none or a value no sticky takes), or its custom color
 * as `#rrggbb`, so a card of the board tells yellow, blue and pink stickies apart (#4118). Nothing
 * for any other kind, which its tone draws.
 */
function colorOf(block: Block): string | undefined {
  if (toneOf(block.kind) !== TILE_TONES.sticky) return undefined;
  const fill: unknown = block.style.fill;
  return isStickyColor(fill) || isHexColor(fill) ? fill : DEFAULT_STICKY_COLOR;
}

/**
 * The color of a tile for a block of `kind`: a sticky's for a kind filled from the stickies'
 * palette (the sticky, whose definition is the stickies plugin's, ADR-0384), plain for a kind with
 * no color of its own, so a kind added later still draws.
 */
function toneOf(kind: string): TileTone {
  const fill = blockDefinition(kind)?.style["fill"];
  if (fill?.type === "color" && fill.palette !== "board") return TILE_TONES.sticky;
  if (kind === FRAME.kind) return TILE_TONES.frame;
  return TILE_TONES.note;
}

/**
 * The schema a summary is read through when it crosses from one thread to another: the shared
 * model itself.
 */
export const BOARD_SUMMARY_SCHEMA = BOARD_SUMMARY;
