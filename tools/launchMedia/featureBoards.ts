/**
 * @module
 * The boards the feature loops are recorded on, made beside the demo vault's own: a sprint board
 * with a frame to drag stickies into, a release flow with three shapes to join, and a reading list
 * for pasting a link and dropping a picture. Each starts with something on it, so none shows the
 * empty board's first-use card.
 */
import { fieldsOf, read, text } from "@notorious/validation";
import type { CoreBridge } from "./coreBridge.ts";
import type { BoardCall } from "./demoBoard.ts";
import type { DemoVault } from "./demoVault.ts";
import { toolCallFor } from "./mediaScript.ts";
import type { ScriptedTurn } from "./scriptedModel.ts";
import { type Point, STICKY_SIDE, WALL_CLUSTER_SIZE, wallCommands } from "./demoBoard.ts";

const BOARD_MADE = fieldsOf({ board: text({ max: 100 }) });

/**
 * The name of the board the stickies clip works on: a frame and two stickies.
 */
export const SPRINT_BOARD_NAME = "Sprint board";

/**
 * The name of the board the connectors clip works on: three shapes in a column and a row.
 */
export const FLOW_BOARD_NAME = "Release flow";

/**
 * The name of the board the link and image clip works on: two stickies and room.
 */
export const READING_BOARD_NAME = "Reading list";

/**
 * The name of the board the zoom clip works on: two frames of stickies, light enough to draw at
 * once in a headless browser.
 */
export const ZOOM_BOARD_NAME = "Research map";

/**
 * The id of the frame on the sprint board.
 */
export const SPRINT_FRAME_ID = "sprint-frame";

/**
 * The id of the first shape on the flow board, Draft.
 */
export const FLOW_FIRST_ID = "flow-draft";

/**
 * The id of the second shape on the flow board, Review.
 */
export const FLOW_SECOND_ID = "flow-review";

/**
 * The id of the third shape on the flow board, Publish.
 */
export const FLOW_THIRD_ID = "flow-publish";

/**
 * The question the cursors clip asks.
 */
export const LINE_UP_QUESTION = "Line up the first six ideas";
const MOVED_IDEAS = ["idea-1", "idea-2", "idea-3", "idea-4", "idea-5", "idea-6"] as const;

/**
 * The ideas the cursors clip drops from the hero board, so the eight that stay lie close together
 * and the clip's picture is filled by them: the six the agent moves and the two a person selects.
 */
const DROPPED_IDEAS = ["idea-9", "idea-10", "idea-11", "idea-12"] as const;

/**
 * The gap between two neighbors of the cursors clip's grid, in board units.
 */
const LINE_UP_GAP = 40;

/**
 * The extra space above the grid's third row, in board units.
 */
const THIRD_ROW_EXTRA = 110;

/**
 * Where the idea at `index` (0 for idea-1) lies in the cursors clip's grid of three columns: the
 * top left corner of its sticky, in board units.
 */
export function lineUpPlace(index: number): Point {
  const pitch = STICKY_SIDE + LINE_UP_GAP;
  const row = Math.floor(index / 3);
  // The third row, the two a person selects, lies lower, so the selection's toolbar has room above it.
  return { x: 100 + (index % 3) * pitch, y: 100 + row * pitch + (row === 2 ? THIRD_ROW_EXTRA : 0) };
}

/**
 * The commands that make the hero board ready for the cursors clip: four ideas removed and the
 * other eight set in a tight grid of three columns, close enough that a small crop holds them all.
 */
export function lineUpSetupCommands(): BoardCall[] {
  const moves: BoardCall[] = Array.from({ length: 8 }, (_, index) => ({
    command: "board.block.move",
    input: { id: `idea-${index + 1}`, ...lineUpPlace(index) },
  }));
  const removals: BoardCall[] = DROPPED_IDEAS.map((id) => ({
    command: "board.block.remove",
    input: { id },
  }));
  return [...removals, ...moves];
}

function add(block: Record<string, unknown>): BoardCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * The commands of the sprint board: a frame holding one sticky, and one sticky beside it.
 */
export function sprintCommands(): BoardCall[] {
  // A frame, a sticky already in it and a loose sticky outside it, as the clip begins.
  return [
    add({
      id: SPRINT_FRAME_ID,
      kind: "frame",
      x: 520,
      y: 80,
      w: 520,
      h: 700,
      title: "Ready for review",
    }),
    add({
      id: "sprint-plan",
      kind: "sticky",
      x: 560,
      y: 180,
      w: 170,
      h: 170,
      text: "Plan the sprint",
      parent: SPRINT_FRAME_ID,
      style: { fill: "light_green" },
    }),
    add({
      id: "sprint-bug",
      kind: "sticky",
      x: 120,
      y: 200,
      w: 170,
      h: 170,
      text: "Fix the login bug",
      style: { fill: "light_pink" },
    }),
  ];
}

/**
 * The commands of the release flow: three shapes in a row of two and one below, unjoined.
 */
export function flowCommands(): BoardCall[] {
  const shape = (id: string, words: string, x: number, y: number): BoardCall =>
    add({
      id,
      kind: "shape",
      x,
      y,
      w: 240,
      h: 120,
      text: words,
      style: { shape: "round_rectangle", fill: "light_blue" },
    });
  return [
    shape(FLOW_FIRST_ID, "Draft", 120, 160),
    shape(FLOW_SECOND_ID, "Review", 620, 160),
    shape(FLOW_THIRD_ID, "Publish", 620, 420),
  ];
}

/**
 * The commands of the reading list: two stickies and a line of text, so the board is not empty.
 */
export function readingCommands(): BoardCall[] {
  return [
    add({
      id: "reading-one",
      kind: "sticky",
      x: -300,
      y: 120,
      w: 170,
      h: 170,
      text: "Reading list",
      style: { fill: "light_yellow" },
    }),
    add({
      id: "reading-two",
      kind: "sticky",
      x: -300,
      y: 330,
      w: 170,
      h: 170,
      text: "Ideas to try",
      style: { fill: "light_pink" },
    }),
  ];
}

/**
 * The commands of the research map: the first two clusters of the large board, each a frame and
 * its stickies, so a small window holds both.
 */
export function zoomCommands(): BoardCall[] {
  return wallCommands().slice(0, 2 * (WALL_CLUSTER_SIZE + 1));
}

/**
 * Makes the four boards in the demo vault's project.
 */
export async function seedFeatureBoards(bridge: CoreBridge, demo: DemoVault): Promise<void> {
  const boards: readonly (readonly [string, BoardCall[]])[] = [
    [SPRINT_BOARD_NAME, sprintCommands()],
    [FLOW_BOARD_NAME, flowCommands()],
    [READING_BOARD_NAME, readingCommands()],
    [ZOOM_BOARD_NAME, zoomCommands()],
  ];
  for (const [name, calls] of boards) {
    const made = await bridge.run("vault.board.create", { name, parent: demo.project });
    const board = read(BOARD_MADE, made, "vault.board.create");
    await bridge.boardRun(board.board, calls);
  }
}

/**
 * The turn that moves six stickies one place along, each by its own tool call, so the agent's tag
 * travels from sticky to sticky while it works.
 */
export function lineUpTurn(board: string): ScriptedTurn {
  const moves = MOVED_IDEAS.map((id, index) => {
    const place = lineUpPlace((index + 1) % MOVED_IDEAS.length);
    return toolCallFor(board, {
      command: "board.block.move",
      input: { id, x: place.x, y: place.y },
    });
  });
  // One round for each move, so the agent's tag goes from block to block over a few seconds.
  const rounds = moves.map((call, index) => ({
    words: index === 0 ? "I will shift the first six ideas one place along." : "\n\nNext one.",
    toolCalls: [call],
    pauseMs: 380,
  }));
  return {
    whenAskedAbout: "line up",
    rounds: [...rounds, { words: "\n\nDone. Six ideas moved.", toolCalls: [] }],
  };
}
