/**
 * @module
 * The generated board of shapes with ovals others have selected, for the performance probe (#4274,
 * ADR-0689): an oval's selection line follows its curve, so it is the outline that costs a frame
 * the most points. Beside the shapes board's own blocks, a patch of its cells are ovals: 200 of them
 * in the middle of the board, which one agent selects, or 7,500, of which fifteen people select 500
 * each. The board, its size and its grid are the shapes board's, so the two readings compare.
 */
import type { SceneBlock, ScenePeer } from "@notorious/canvas";
import { SHAPE } from "@notorious/plugin-shapes/model";
import { generatedId, type HarnessBoard } from "./fixtures/baseBoards.ts";
import { shapesGeneratedBoard } from "./fixtures/styleBoards.ts";

/**
 * How many blocks a row of the largest generated board holds.
 */
const BOARD_COLUMNS = 100;

/**
 * A patch of the largest generated board's cells: its first column and row, and how many of each.
 */
interface CellPatch {
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  readonly rows: number;
}

/**
 * Who selects the ovals: one agent 200 of them, or a crowd of fifteen people 500 each.
 */
export type OvalSelectors = "agent" | "crowd";

/**
 * The 200 ovals the agent selects, twenty across and ten down in the middle of the board: the shape
 * of the room the probe's pan leaves them, so all of them stay on screen while it circles.
 */
const AGENT_PATCH: CellPatch = Object.freeze({ column: 40, row: 45, columns: 20, rows: 10 });

/**
 * One person's 500 ovals in the crowd's board, twenty across and twenty-five down.
 */
const PERSON_PATCH = Object.freeze({ columns: 20, rows: 25 });

/**
 * How many people the crowd is: five patches across and three down.
 */
const CROWD_SIZE = 15;

/**
 * The names of the crowd, as long as people's names are, since each selection draws its name.
 */
const CROWD_NAMES = Object.freeze(["Ayo", "Ben Okafor", "Mei", "Sam Rivera", "Ines"]);

/**
 * The ids of a patch's blocks, row by row.
 */
function patchIds(patch: CellPatch): readonly string[] {
  return Array.from({ length: patch.columns * patch.rows }, (_, at) => {
    const row = patch.row + Math.floor(at / patch.columns);
    return generatedId(row * BOARD_COLUMNS + patch.column + at % patch.columns);
  });
}

/**
 * Everyone who selects ovals on the board of `selectors`, as presence brings them: the agent with
 * its 200, or fifteen people with 500 each and none of them sharing an oval.
 */
export function ovalSelectors(selectors: OvalSelectors): readonly ScenePeer[] {
  if (selectors === "agent") {
    return [{
      session: "agent-ovals",
      name: "Research agent",
      kind: "agent",
      cursor: null,
      selection: patchIds(AGENT_PATCH),
    }];
  }
  const across = BOARD_COLUMNS / PERSON_PATCH.columns;
  return Array.from({ length: CROWD_SIZE }, (_, at): ScenePeer => ({
    session: `person-${at}`,
    name: CROWD_NAMES[at % CROWD_NAMES.length] ?? "Ayo",
    kind: "person",
    cursor: null,
    selection: patchIds({
      ...PERSON_PATCH,
      column: (at % across) * PERSON_PATCH.columns,
      row: Math.floor(at / across) * PERSON_PATCH.rows,
    }),
  }));
}

/**
 * The generated board of shapes with every block that `selectors` select an oval, each holding the
 * word the shapes board's shapes hold.
 */
export function outlinedSelectionBoard(count: unknown, selectors: OvalSelectors): HarnessBoard {
  const board = shapesGeneratedBoard(count);
  const ovals = new Set(ovalSelectors(selectors).flatMap((peer) => peer.selection ?? []));
  const blocks = board.blocks.map((block): SceneBlock =>
    ovals.has(block.id)
      ? { ...block, kind: SHAPE.kind, title: "", text: "Step", style: { shape: "circle" } }
      : block
  );
  return { ...board, blocks, results: board.results.filter((result) => !ovals.has(result.block)) };
}
