/**
 * @module
 * What the everyday run (#1379) reads from the app, and the comparison of what came back after
 * a restart with what was left. The run reads the app's state (`app.state`), the board on
 * screen (`board.open`) and the camera kept for it (`app.board.camera.read`) through the page's
 * own bound function, each through a schema here, into one `AppSnapshot`. It takes one just
 * before Quit and one after the next start; `compareSnapshots` lists every difference, and the
 * run passes only when there is none.
 *
 * ```mermaid
 * flowchart LR
 *   State[app.state] --> Read[schemas]
 *   Board[board.open] --> Read
 *   Camera[app.board.camera.read] --> Read
 *   Read --> Left[snapshot as left]
 *   Read --> Back[snapshot after the restart]
 *   Left --> Compare[compareSnapshots]
 *   Back --> Compare
 *   Compare --> Differences[every difference, or none]
 * ```
 */
import {
  fieldsOf,
  type InferReadonly,
  list,
  nullable,
  number,
  oneOf,
  optional,
  read,
  text,
  unknownValue,
} from "@notorious/validation";

/**
 * The farthest a coordinate kept by the app may lie from where it was left, in board units.
 * The app keeps exact numbers, so anything past rounding is a lost edit.
 */
export const POSITION_TOLERANCE = 0.01;

/**
 * The farthest the camera's center may lie from where it was left, in board units: the page
 * keeps it as it last moved, at most every half second, so the run waits for it to settle.
 */
export const CAMERA_TOLERANCE = 0.5;

/**
 * The farthest the zoom may lie from where it was left.
 */
export const ZOOM_TOLERANCE = 0.0001;

/**
 * The longest text a difference quotes, so a huge text does not flood the report.
 */
export const QUOTE_LENGTH = 80;

/**
 * A coordinate as the core keeps it.
 */
const COORDINATE = number({ min: -1e9, max: 1e9 });

/**
 * A size as the core keeps it.
 */
const SIZE = number({ min: 1, max: 1e6 });

/**
 * A block on the board, as much of it as the run checks.
 */
export const BLOCK_RECORD = fieldsOf({
  id: text({ max: 64, pattern: /^[A-Za-z0-9_-]{1,64}$/ }),
  kind: text({ max: 32, pattern: /^[a-zA-Z]{1,32}$/ }),
  text: text({ max: 1_000_000 }),
  x: COORDINATE,
  y: COORDINATE,
  w: SIZE,
  h: SIZE,
});

/**
 * One block, read.
 */
export type BlockRecord = InferReadonly<typeof BLOCK_RECORD>;

/**
 * The board as `board.open` answers it, as much as the run checks.
 */
export const BOARD_RECORD = fieldsOf({
  board: text({ max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }),
  blocks: list(BLOCK_RECORD, { max: 100_000 }),
});

/**
 * One entry of the vault's tree: a project or a board.
 */
export const TREE_ENTRY = fieldsOf({
  kind: oneOf(["project", "board"]),
  name: text({ max: 200 }),
  documentId: nullable(text({ max: 26 })),
});

/**
 * One tree entry, read.
 */
export type TreeEntry = InferReadonly<typeof TREE_ENTRY>;

/**
 * The open vault, as `app.state` answers it.
 */
export const VAULT_RECORD = fieldsOf({
  id: text({ max: 26 }),
  name: text({ max: 200 }),
  path: text({ max: 32_767 }),
  board: nullable(text({ max: 26 })),
});

/**
 * The app's state, as much as the run checks: the open vault, its tree, the default vault place,
 * and the crash the last run ended in, null when it ended well.
 */
export const APP_RECORD = fieldsOf({
  vault: nullable(VAULT_RECORD),
  entries: list(TREE_ENTRY, { max: 100_000 }),
  defaultLocation: text({ max: 32_767 }),
  crash: optional(unknownValue()),
});

/**
 * The app's state, read.
 */
export type AppRecord = InferReadonly<typeof APP_RECORD>;

/**
 * The camera kept for a board: the board point at the screen's center, and the zoom.
 */
export const CAMERA_RECORD = fieldsOf({
  camera: nullable(fieldsOf({ x: COORDINATE, y: COORDINATE, zoom: number({ min: 0, max: 1e3 }) })),
});

/**
 * A kept camera, read.
 */
export type CameraRecord = NonNullable<InferReadonly<typeof CAMERA_RECORD>["camera"]>;

/**
 * Everything the run compares across a restart.
 */
export interface AppSnapshot {
  /**
   * The open vault: its id, name and folder.
   */
  readonly vault: { readonly id: string; readonly name: string; readonly path: string };
  /**
   * The board on screen.
   */
  readonly board: string;
  /**
   * Every project and board in the vault.
   */
  readonly entries: readonly TreeEntry[];
  /**
   * Every block on the board on screen.
   */
  readonly blocks: readonly BlockRecord[];
  /**
   * The camera kept for that board, or null when none is kept.
   */
  readonly camera: CameraRecord | null;
}

/**
 * Reads the three answers into one snapshot. Throws a `ValidationError` naming the first
 * problem when an answer is not what the app answers, and when no vault or board is open.
 */
export function snapshotOf(state: unknown, board: unknown, camera: unknown): AppSnapshot {
  const app = read(APP_RECORD, state, "app.state");
  const shown = read(BOARD_RECORD, board, "board.open");
  const kept = read(CAMERA_RECORD, camera, "app.board.camera.read");
  const vault = read(VAULT_RECORD, app.vault, "app.state.vault");
  return {
    vault: { id: vault.id, name: vault.name, path: vault.path },
    board: shown.board,
    entries: app.entries,
    blocks: shown.blocks,
    camera: kept.camera,
  };
}

/**
 * `value` quoted for a report, cut at `QUOTE_LENGTH` characters.
 */
export function quoted(value: string): string {
  const cut = value.length > QUOTE_LENGTH ? `${value.slice(0, QUOTE_LENGTH)}…` : value;
  return JSON.stringify(cut);
}

/**
 * True when two numbers lie within `tolerance` of each other; a number that is not finite is
 * never near anything.
 */
function near(left: number, right: number, tolerance: number): boolean {
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= tolerance;
}

/**
 * The differences between a block as left and as it came back.
 */
export function blockDifferences(left: BlockRecord, back: BlockRecord): string[] {
  const name = `${left.kind} ${left.id}`;
  const differences: string[] = [];
  if (left.kind !== back.kind) differences.push(`${name} came back as a ${back.kind}`);
  if (left.text !== back.text) {
    differences.push(`${name} text was ${quoted(left.text)} and came back ${quoted(back.text)}`);
  }
  for (const field of ["x", "y", "w", "h"] as const) {
    if (!near(left[field], back[field], POSITION_TOLERANCE)) {
      differences.push(`${name} ${field} was ${left[field]} and came back ${back[field]}`);
    }
  }
  return differences;
}

/**
 * The differences between the blocks as left and as they came back, matched by id.
 */
export function blocksDifferences(
  left: readonly BlockRecord[],
  back: readonly BlockRecord[],
): string[] {
  const backById = new Map(back.map((block) => [block.id, block]));
  const leftIds = new Set(left.map((block) => block.id));
  const differences: string[] = [];
  for (const block of left) {
    const returned = backById.get(block.id);
    if (returned === undefined) differences.push(`${block.kind} ${block.id} did not come back`);
    else differences.push(...blockDifferences(block, returned));
  }
  for (const block of back) {
    if (!leftIds.has(block.id)) differences.push(`${block.kind} ${block.id} came back unasked`);
  }
  return differences;
}

/**
 * The differences between the vault's tree as left and as it came back.
 */
export function entriesDifferences(
  left: readonly TreeEntry[],
  back: readonly TreeEntry[],
): string[] {
  const key = (entry: TreeEntry) => `${entry.kind} ${quoted(entry.name)} ${entry.documentId}`;
  const backKeys = new Set(back.map(key));
  const leftKeys = new Set(left.map(key));
  return [
    ...[...leftKeys].filter((entry) => !backKeys.has(entry)).map((entry) =>
      `the ${entry} did not come back`
    ),
    ...[...backKeys].filter((entry) => !leftKeys.has(entry)).map((entry) =>
      `the ${entry} came back unasked`
    ),
  ];
}

/**
 * Whether two kept cameras are the very same view: both present, with the same place and zoom to
 * the last digit. A camera that is moving, or none, is not the same as another.
 */
export function sameCamera(left: CameraRecord | null, right: CameraRecord | null): boolean {
  return left !== null && right !== null && left.x === right.x && left.y === right.y &&
    left.zoom === right.zoom;
}

/**
 * `snapshot` with its camera replaced: the view the app kept after something moved it.
 */
export function withCamera(snapshot: AppSnapshot, camera: CameraRecord): AppSnapshot {
  return { ...snapshot, camera };
}

/**
 * The differences between the camera as left and as it came back.
 */
export function cameraDifferences(left: CameraRecord | null, back: CameraRecord | null): string[] {
  if (left === null && back === null) return [];
  if (left === null || back === null) {
    return [`the camera was ${JSON.stringify(left)} and came back ${JSON.stringify(back)}`];
  }
  const centered = near(left.x, back.x, CAMERA_TOLERANCE) &&
    near(left.y, back.y, CAMERA_TOLERANCE);
  const zoomed = near(left.zoom, back.zoom, ZOOM_TOLERANCE);
  return centered && zoomed
    ? []
    : [`the camera was ${JSON.stringify(left)} and came back ${JSON.stringify(back)}`];
}

/**
 * Every difference between the app as it was left and as it came back after a restart: the
 * vault, the board on screen, the vault's tree, every block's kind, text, place and size, and
 * the camera. None means everything came back as left.
 */
export function compareSnapshots(left: AppSnapshot, back: AppSnapshot): string[] {
  const differences: string[] = [];
  for (const field of ["id", "name", "path"] as const) {
    if (left.vault[field] !== back.vault[field]) {
      differences.push(
        `the vault's ${field} was ${quoted(left.vault[field])} and came back ` +
          quoted(back.vault[field]),
      );
    }
  }
  if (left.board !== back.board) {
    differences.push(`the board on screen was ${left.board} and came back ${back.board}`);
  }
  return [
    ...differences,
    ...entriesDifferences(left.entries, back.entries),
    ...blocksDifferences(left.blocks, back.blocks),
    ...cameraDifferences(left.camera, back.camera),
  ];
}
