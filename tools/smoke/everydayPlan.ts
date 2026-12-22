/**
 * @module
 * What the everyday run on the built Windows app (#1379) does and what each step must leave,
 * as data and pure checks, so the plan is tested apart from the app. The run makes a vault
 * named `VAULT_NAME` by its typed path, the first project and a board, places a note, a sticky
 * and a shape (`BLOCK_PLANS`) and types into each, edits the note again, moves each block,
 * resizes each, selects all three and moves them together, then zooms and scrolls the camera.
 * After each step it reads the board and holds it to the step's check here: the text typed,
 * the move made, the size grown. A step whose check fails stops the run with the reason.
 *
 * ```mermaid
 * flowchart LR
 *   Vault[vault by typed path] --> Project[first project] --> Board[new board]
 *   Board --> Blocks[note, sticky, shape, typed into] --> Edit[note edited]
 *   Edit --> Move[each moved] --> Resize[each resized] --> Together[all selected, moved]
 *   Together --> Camera[zoomed and scrolled] --> Quit[Exit] --> Start[started again]
 *   Start --> Compare[everything as left]
 * ```
 */
import type { AppSnapshot, BlockRecord, CameraRecord } from "./boardSnapshot.ts";
import type { Point, Rectangle } from "./pageDriver.ts";

/**
 * The vault's name, typed on the onboarding's vault step.
 */
export const VAULT_NAME = "Everyday";

/**
 * The first project's name, typed on the onboarding's project step.
 */
export const PROJECT_NAME = "Groceries";

/**
 * The board the run makes and works on, named as it is made.
 */
export const BOARD_NAME = "Weekly plan";

/**
 * The farthest a block may land from where a step meant it to, in board units: the page may
 * round a drag to whole pixels.
 */
export const STEP_TOLERANCE = 1;

/**
 * One block the run places and works on.
 */
export interface BlockPlan {
  /**
   * The block's kind as the core names it, and the tool rail's `data-tool` for it.
   */
  readonly kind: string;
  /**
   * Where it is placed, in page pixels from the canvas's top left: the click that places a
   * note or a sticky centered on it, or where a shape's drag starts.
   */
  readonly place: Point;
  /**
   * Where a shape's drag ends, or null for a block placed with a click.
   */
  readonly drawTo: Point | null;
  /**
   * The lines typed into it as it is made, Enter between them.
   */
  readonly lines: readonly string[];
}

/**
 * The note, the sticky and the shape, placed apart so every move and resize below keeps them
 * apart and inside a canvas of the app's first window size.
 */
export const BLOCK_PLANS: readonly BlockPlan[] = [
  { kind: "note", place: { x: 260, y: 170 }, drawTo: null, lines: ["Milk", "Bread"] },
  { kind: "sticky", place: { x: 640, y: 170 }, drawTo: null, lines: ["Call the plumber"] },
  { kind: "shape", place: { x: 200, y: 420 }, drawTo: { x: 380, y: 530 }, lines: ["Budget"] },
];

/**
 * Where a kind's tool is pressed on the rail, from the More tools panel when the rail does not pin
 * it: the rail's own button, the panel's button and the kind's row in it.
 */
export function toolSelectors(kind: string): {
  readonly slot: string;
  readonly more: string;
  readonly row: string;
} {
  return {
    slot: `[data-slot="tool-rail"] button[data-tool="${kind}"]`,
    more: '[data-slot="tool-rail"] [data-more]',
    row: `[data-tool-row="${kind}"] .nui-tools-row__pick`,
  };
}

/**
 * The line typed at the end of the note when it is edited again.
 */
export const NOTE_EDIT = "Eggs";

/**
 * How far each block is moved on its own, in page pixels at 100%.
 */
export const MOVE: Point = { x: 40, y: 30 };

/**
 * How far each block's bottom right corner is pulled when it is resized.
 */
export const RESIZE: Point = { x: 40, y: 30 };

/**
 * How far a resize handle of a sticky or a shape stands from the corner of what is drawn, in page
 * pixels: the selection frame is drawn outside it (measured on the build, 15 on every side).
 */
export const FRAME_OFFSET: Point = { x: 15, y: 15 };

/**
 * How far the three blocks are moved together once all are selected.
 */
export const TOGETHER: Point = { x: 60, y: 40 };

/**
 * How far the mouse wheel scrolls the camera, in pixels.
 */
export const SCROLL = 200;

/**
 * The words added to the sticky as the last edit, with Exit chosen at once after it, before
 * the run sees the core hold it: a quit in the middle of a save.
 */
export const LAST_EDIT = " today";

/**
 * The text a block plan is typed with.
 */
export function typedText(plan: BlockPlan): string {
  return plan.lines.join("\n");
}

/**
 * The note's text once it is edited again.
 */
export function editedText(text: string): string {
  return `${text}\n${NOTE_EDIT}`;
}

/**
 * Where the board is on the page: the page point of the board's origin, and the zoom.
 */
export interface BoardView {
  /**
   * The page x of board x 0.
   */
  readonly left: number;
  /**
   * The page y of board y 0.
   */
  readonly top: number;
  /**
   * Page pixels per board unit.
   */
  readonly zoom: number;
}

/**
 * The view learned from a block placed with a click at `click` at `zoom`: the page centers the
 * block it places on the click.
 */
export function viewFromPlacement(click: Point, block: BlockRecord, zoom: number): BoardView {
  return {
    left: click.x - (block.x + block.w / 2) * zoom,
    top: click.y - (block.y + block.h / 2) * zoom,
    zoom,
  };
}

/**
 * The view of a camera kept as the board point at the canvas's center and a zoom
 * (`cameraKeeper.ts`), on a canvas at `canvas` on the page.
 */
export function viewFromCamera(camera: CameraRecord, canvas: Rectangle): BoardView {
  return {
    left: canvas.x + canvas.width / 2 - camera.x * camera.zoom,
    top: canvas.y + canvas.height / 2 - camera.y * camera.zoom,
    zoom: camera.zoom,
  };
}

/**
 * `snapshot` with the block `id` holding `text`: what must come back after an edit the run did
 * not wait for.
 */
export function withText(snapshot: AppSnapshot, id: string, text: string): AppSnapshot {
  return {
    ...snapshot,
    blocks: snapshot.blocks.map((block) => block.id === id ? { ...block, text } : block),
  };
}

/**
 * The page point of a board point in `view`.
 */
export function pageOf(view: BoardView, board: Point): Point {
  return { x: view.left + board.x * view.zoom, y: view.top + board.y * view.zoom };
}

/**
 * A block's center, in board units.
 */
export function centerOf(block: BlockRecord): Point {
  return { x: block.x + block.w / 2, y: block.y + block.h / 2 };
}

/**
 * A block's bottom right corner, where its resize handle is, in board units.
 */
export function cornerOf(block: BlockRecord): Point {
  return { x: block.x + block.w, y: block.y + block.h };
}

/**
 * `point` moved by `delta`.
 */
export function shifted(point: Point, delta: Point): Point {
  return { x: point.x + delta.x, y: point.y + delta.y };
}

/**
 * True when two numbers lie within `STEP_TOLERANCE`; a number that is not finite is near
 * nothing.
 */
function near(left: number, right: number): boolean {
  return Number.isFinite(left) && Number.isFinite(right) &&
    Math.abs(left - right) <= STEP_TOLERANCE;
}

/**
 * Why `block` is not the `kind` with `text` a step made, or null when it is.
 */
export function madeProblem(block: BlockRecord, kind: string, text: string): string | null {
  if (block.kind !== kind) return `a ${kind} was made but a ${block.kind} came`;
  return block.text === text
    ? null
    : `the ${kind} holds ${JSON.stringify(block.text)}, not ${JSON.stringify(text)}`;
}

/**
 * Why `after` is not `before` moved by `delta` page pixels at `zoom` with its size kept, or
 * null when it is.
 */
export function movedProblem(
  before: BlockRecord,
  after: BlockRecord,
  delta: Point,
  zoom: number,
): string | null {
  const wanted = { x: before.x + delta.x / zoom, y: before.y + delta.y / zoom };
  const placed = near(after.x, wanted.x) && near(after.y, wanted.y);
  const sized = near(after.w, before.w) && near(after.h, before.h);
  if (placed && sized) return null;
  return `the ${before.kind} moved from (${before.x}, ${before.y}) to (${after.x}, ${after.y}) ` +
    `at ${after.w} by ${after.h}, not to (${wanted.x}, ${wanted.y}) at ${before.w} by ${before.h}`;
}

/**
 * Why `after` is not `before` grown by its corner pulled `delta` page pixels at `zoom`, or null
 * when it is. Its top left corner stays; its width grows by the pull, and so does its height,
 * unless the kind keeps its proportions, when the height grows with the width.
 */
export function grewProblem(
  before: BlockRecord,
  after: BlockRecord,
  delta: Point,
  zoom: number,
): string | null {
  const kept = near(after.x, before.x) && near(after.y, before.y);
  const wide = near(after.w, before.w + delta.x / zoom);
  const tall = near(after.h, before.h + delta.y / zoom) ||
    near(after.h / after.w, before.h / before.w);
  if (kept && wide && tall && after.h > before.h) return null;
  return `the ${before.kind} went from ${before.w} by ${before.h} at (${before.x}, ${before.y}) ` +
    `to ${after.w} by ${after.h} at (${after.x}, ${after.y}) when pulled by ` +
    `(${delta.x}, ${delta.y})`;
}

/**
 * The block with `id` in `blocks`, or null.
 */
export function blockById(blocks: readonly BlockRecord[], id: string): BlockRecord | null {
  return blocks.find((block) => block.id === id) ?? null;
}

/**
 * The block in `blocks` that `known` does not hold, when exactly one is new; else null.
 */
export function newBlock(
  blocks: readonly BlockRecord[],
  known: ReadonlySet<string>,
): BlockRecord | null {
  const fresh = blocks.filter((block) => !known.has(block.id));
  return fresh.length === 1 ? fresh[0] ?? null : null;
}
