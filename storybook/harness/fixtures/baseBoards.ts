/**
 * @module
 *
 * The boards every story starts from: the board shape the harness takes, the small board and the generated, per kind and convertible boards.
 */
import type { LineResult, Rect, SceneBlock, SceneConnector } from "@notorious/canvas";
import type { Layer } from "@notorious/model/blocks";
import type { HarnessLinks } from "../fakeVault.ts";
import { blockDefinition, NO_STYLE } from "@notorious/model/blocks";
import type { Tag } from "@notorious/protocol";

/**
 * A board as the harness takes it: its blocks and connectors, and the Solve results the core
 * would send for its notes.
 */
export interface HarnessBoard {
  readonly blocks: readonly SceneBlock[];
  readonly connectors: readonly SceneConnector[];
  readonly results: readonly {
    readonly block: string;
    readonly lines: readonly LineResult[];
    /**
     * The note's Total as its Solve worker worked it out (ADR-0165); none when it has none.
     */
    readonly total?: string;
  }[];
  /**
   * The vault the board's link cards point into, and the board's own document id; none for a
   * board with no link cards.
   */
  readonly links?: HarnessLinks;
  /**
   * The board's tags (#231, ADR-0123); none for a board with none.
   */
  readonly tags?: readonly Tag[];
  /**
   * The board's layers from the bottom up (ADR-0134); none for Default alone.
   */
  readonly layers?: readonly Layer[];
}

/**
 * The most blocks a generated board has: the canvas budget's board size.
 */
export const MAX_GENERATED_BLOCKS = 10_000;

/**
 * The size of one cell of a generated board's grid, and of the gap between its cards.
 */
const CELL = Object.freeze({ w: 260, h: 220, gap: 40 });

/**
 * A note with its defaults filled in.
 */
export function note(
  fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "x" | "y">,
): SceneBlock {
  return {
    kind: "note",
    w: 300,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The small board's cards, one row each: id, kind, place and size, title and text. All but
 * the frame sit in the frame.
 */
const SMALL_BOARD: readonly (readonly [string, SceneBlock["kind"], Rect, string, string])[] = [
  ["frame-trip", "frame", { x: 0, y: 0, w: 1040, h: 620 }, "Lisbon trip", ""],
  [
    "note-budget",
    "note",
    { x: 40, y: 60, w: 320, h: 260 },
    "Budget",
    "# Travel\nFlights: 2 * 420\nHotel: 5 * 135\nTotal: Flights + Hotel",
  ],
  [
    "note-days",
    "note",
    { x: 400, y: 60, w: 300, h: 220 },
    "Days off",
    "Leave: 12 days\nUsed: 5 days\nLeft: Leave - Used",
  ],
  [
    "note-plan",
    "note",
    { x: 400, y: 320, w: 300, h: 200 },
    "Plan",
    "Tram 28 on the first morning.\nBook the Belem tower a week ahead.",
  ],
  [
    "sticky-pack",
    "sticky",
    { x: 740, y: 60, w: 240, h: 180 },
    "Pack",
    "Adapter, sunscreen",
  ],
  [
    "sticky-ask",
    "sticky",
    { x: 740, y: 280, w: 240, h: 180 },
    "Ask Sam",
    "Airport pickup?",
  ],
];

/**
 * The small board: a frame with three notes (two that work things out, one of prose) and two
 * stickies, a connector from the plan to the budget, and the budget's and the days' results.
 */
export function smallBoard(): HarnessBoard {
  // Every block but the frame sits in the frame.
  const blocks = SMALL_BOARD.map(([id, kind, rect, title, text]) =>
    note({
      id,
      kind,
      ...rect,
      title,
      text,
      parent: blockDefinition(kind)?.canContain === true ? null : "frame-trip",
    })
  );
  return {
    blocks,
    connectors: [{
      id: "connector-plan",
      from: "note-plan",
      to: "note-budget",
      label: "",
    }],
    results: [
      {
        block: "note-budget",
        lines: solveLines([[1, "840"], [2, "675"], [3, "1,515"]]),
      },
      {
        block: "note-days",
        lines: solveLines([[0, "12 days"], [1, "5 days"], [2, "7 days"]]),
      },
    ],
  };
}

/**
 * Solve results for the given lines, each line with its worked out text.
 */
function solveLines(
  lines: readonly (readonly [number, string])[],
): LineResult[] {
  return lines.map(([line, text]) => ({ line, text, error: false }));
}

/**
 * A count of blocks a generated board can have: a whole number from 0 to
 * MAX_GENERATED_BLOCKS. Anything else (not a number, not finite, negative) is refused as 0 or
 * kept to the limit.
 */
export function generatedCount(count: unknown): number {
  if (typeof count !== "number" || Number.isNaN(count) || count <= 0) return 0;
  return Math.min(MAX_GENERATED_BLOCKS, Math.floor(count));
}

/**
 * A board of `count` blocks in a square grid, every fifth a sticky and the rest notes with a
 * few lines each, numbered so a story can name any of them.
 */
export function generatedBoard(count: unknown): HarnessBoard {
  const total = generatedCount(count);
  const columns = Math.max(1, Math.ceil(Math.sqrt(total)));
  const blocks: SceneBlock[] = [];
  const results: { block: string; lines: LineResult[] }[] = [];
  // Row by row: each block's cell, its kind, and the results its lines would work out to.
  for (let index = 0; index < total; index++) {
    const id = generatedId(index);
    const x = (index % columns) * (CELL.w + CELL.gap);
    const y = Math.floor(index / columns) * (CELL.h + CELL.gap);
    const sticky = index % 5 === 4;
    blocks.push(note({
      id,
      kind: sticky ? "sticky" : "note",
      x,
      y,
      w: CELL.w,
      h: CELL.h,
      title: sticky ? `Idea ${index + 1}` : `Note ${index + 1}`,
      text: sticky ? "Ask the team" : `Hours: ${index % 12} * 8\nRate: 95\nCost: Hours * Rate`,
    }));
    if (!sticky) {
      results.push({
        block: id,
        lines: solveLines([[0, `${(index % 12) * 8}`], [1, "95"]]),
      });
    }
  }
  return { blocks, connectors: [], results };
}

/**
 * The id of a generated board's block at an index, padded so ids sort in board order.
 */
export function generatedId(index: number): string {
  const whole = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return `block-${String(whole).padStart(5, "0")}`;
}

/**
 * A board with one block of each kind side by side and room around each, for the stories that
 * check what each kind offers when it is selected: a note that works things out, a sticky and
 * an empty frame.
 */
export function perKindBoard(): HarnessBoard {
  // Side by side, 100 board units apart, so no handle of one reaches another.
  return {
    blocks: [
      note({
        id: "kind-note",
        x: 0,
        y: 0,
        w: 320,
        h: 200,
        title: "Budget",
        text: "Flights: 2 * 420\nHotel: 5 * 135",
      }),
      note({
        id: "kind-sticky",
        kind: "sticky",
        x: 420,
        y: 0,
        w: 220,
        h: 200,
        text: "Pack",
      }),
      note({
        id: "kind-frame",
        kind: "frame",
        x: 740,
        y: 0,
        w: 420,
        h: 320,
        title: "Week one",
      }),
    ],
    connectors: [],
    results: [{
      block: "kind-note",
      lines: solveLines([[0, "840"], [1, "675"]]),
    }],
  };
}

/**
 * The switch type board (#173): a sticky, a text block and a note side by side, a frame beside
 * them that does not convert, and a connector from the sticky to the note.
 */
export function convertibleBoard(): HarnessBoard {
  // Side by side, 120 or more board units apart, so no handle of one reaches another.
  return {
    blocks: [
      note({
        id: "convert-sticky",
        kind: "sticky",
        x: 0,
        y: 0,
        w: 200,
        h: 200,
        text: "Hello",
        style: { fill: "orange" },
      }),
      note({
        id: "convert-text",
        kind: "textBlock",
        x: 320,
        y: 80,
        w: 180,
        h: 42,
        text: "A heading",
      }),
      note({
        id: "convert-note",
        x: 620,
        y: 0,
        w: 320,
        h: 200,
        title: "Plan",
        text: "Flights: 2 * 420",
      }),
      note({
        id: "convert-frame",
        kind: "frame",
        x: 1_040,
        y: 0,
        w: 320,
        h: 240,
        title: "Week",
      }),
    ],
    connectors: [{
      id: "convert-line",
      from: "convert-sticky",
      to: "convert-note",
      label: "",
    }],
    results: [],
  };
}
