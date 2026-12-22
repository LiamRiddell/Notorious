/**
 * @module
 * The alpha board (#1819): 10,000 blocks of every kind the alpha ships at once, which the performance
 * probe pans and zooms against `canvas.pan-zoom.fps` and reads the selection of against
 * `canvas.selection.alpha.p95-frame`. The generated board's grid, every cell one kind in a fixed
 * order: groups of five (with the group itself) first, then, nine to a round, a text block, a note,
 * a sticky, a shape, a frame, an image, a drawing, a link card for a web page and a board link. The
 * notes carry a comment pin each. The kinds held back for the alpha (tables, diagrams, mind maps)
 * are not on it.
 */
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";
import { linkCardsBoard, linkPageCards } from "./linkFixtures.ts";
import { drawingsGeneratedBoard } from "./strokeFixtures.ts";
import { stickiesGeneratedBoard } from "./stickyBoardFixtures.ts";

/**
 * How one of the kinds the largest boards make fills a cell, and how the groups' boxes are fitted
 * once every block is made.
 */
export interface AlphaMakers {
  readonly text: (index: number) => Partial<SceneBlock>;
  readonly note: (index: number) => Partial<SceneBlock>;
  readonly shape: (index: number) => Partial<SceneBlock>;
  readonly frame: (index: number) => Partial<SceneBlock>;
  readonly image: (index: number) => Partial<SceneBlock>;
  readonly group: (index: number) => Partial<SceneBlock>;
  readonly fit: (blocks: readonly SceneBlock[]) => readonly SceneBlock[];
}

/**
 * How many cells a round of the board takes: a group and its five, then two rounds of the nine.
 */
export const ALPHA_ROUND = 24;

/**
 * How many cells the groups take at the start of a round.
 */
const GROUP_CELLS = 6;

/**
 * What a slot of the round reads to make its cell: the cell the generated board gives it, its index,
 * the makers of the kinds the board fills itself, and the other boards' blocks it takes whole.
 */
interface SlotParts {
  readonly cell: SceneBlock;
  readonly index: number;
  readonly makers: AlphaMakers;
  readonly stickies: readonly SceneBlock[];
  readonly drawings: readonly SceneBlock[];
  readonly cards: readonly (SceneBlock | undefined)[];
  readonly boards: readonly (SceneBlock | undefined)[];
}

/**
 * A made block placed in the cell the board gives it, keeping its own fields: a card and a board
 * link are made on their own boards and moved into the cell.
 */
function inCell(parts: SlotParts, made: SceneBlock | undefined): SceneBlock {
  const { cell } = parts;
  return { ...(made ?? cell), x: cell.x, y: cell.y, w: cell.w, h: cell.h };
}

/**
 * How each of the nine cells that follow the group is made, in order: a text block, a note, a
 * sticky, a shape, a frame, an image, a drawing, a link card for a web page and a board link. A
 * kind's name comes from what its maker makes, never from a list here (the kind name rule).
 */
const ALPHA_SLOTS: readonly ((parts: SlotParts) => SceneBlock)[] = Object.freeze([
  (parts) => ({ ...parts.cell, ...parts.makers.text(parts.index) }),
  (parts) => ({ ...parts.cell, ...parts.makers.note(parts.index) }),
  (parts) => parts.stickies[parts.index] ?? parts.cell,
  (parts) => ({ ...parts.cell, ...parts.makers.shape(parts.index) }),
  (parts) => ({ ...parts.cell, ...parts.makers.frame(parts.index) }),
  (parts) => ({ ...parts.cell, ...parts.makers.image(parts.index) }),
  (parts) => parts.drawings[parts.index] ?? parts.cell,
  (parts) => inCell(parts, parts.cards[parts.index]),
  (parts) => inCell(parts, parts.boards[parts.index]),
]);

/**
 * How many kinds the alpha board holds: the one of its groups and one for each slot of the round.
 */
export const ALPHA_KIND_COUNT = ALPHA_SLOTS.length + 1;

/**
 * The generated board of `count` cells made the alpha board, with the vault its board links point
 * into.
 */
export function alphaBoard(count: unknown, makers: AlphaMakers): HarnessBoard {
  const base = generatedBoard(count);
  const stickies = stickiesGeneratedBoard(count).blocks;
  const drawings = drawingsGeneratedBoard(count).blocks;
  const cards = linkPageCards(base.blocks.length);
  const boards = linkCardsBoard(base.blocks.length);
  const blocks = base.blocks.map((cell, index): SceneBlock => {
    const slot = index % ALPHA_ROUND;
    if (slot < GROUP_CELLS) return { ...cell, ...makers.group(index) };
    const make = ALPHA_SLOTS[(slot - GROUP_CELLS) % ALPHA_SLOTS.length];
    if (make === undefined) return cell;
    return make({ cell, index, makers, stickies, drawings, cards, boards: boards.blocks });
  });
  return {
    blocks: makers.fit(blocks),
    connectors: [],
    results: [],
    ...(boards.links === undefined ? {} : { links: boards.links }),
  };
}
