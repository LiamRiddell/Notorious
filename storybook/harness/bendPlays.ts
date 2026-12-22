/// <reference lib="dom" />
/**
 * @module
 * Play steps for bend handles (`Canvas/Board/Bend a connector`, #102, #529, ADR-0198): a line is
 * selected with a click, the small handle at its middle is dragged off to one side so the line
 * bends through the point it was dropped at, the handle that is then on that point is dragged
 * again so the line follows, and two quick presses on it straighten the line.
 */
import { boardToScreen, type ConnectorPath, type Point, pointAlong } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, dragOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The line the plays bend: Mover's line to Hub on the elbowed sheet.
 */
const LINE = "line-moving";

/**
 * The line the piece plays move: on the elbowed sheet, the one from a sticky's right side to the
 * left side of another below and to its right, which runs in three pieces with an upright one
 * between. Hub and Mover's line has open ends, so the router gives it the fewest bends, one.
 */
const ELBOW_LINE = "line-right-left";

/**
 * How far, in screen pixels, the first drag takes the handle from the middle of the line.
 */
const PULL = 140;

/**
 * How far, in screen pixels, a piece is slid sideways: the pieces on either side stay on their
 * blocks' faces, so it is a short way at the zoom the sheet is fitted at.
 */
const SLIDE = 20;

/**
 * The points of a path from its start to its end, through its drawn line.
 */
function walk(path: ConnectorPath): readonly Point[] {
  return [path.start, ...path.line.slice(1, -1), path.end];
}

/**
 * The points the line now bends through.
 */
function bentThrough(state: HarnessState, id = LINE): readonly Point[] {
  return state.connectors().find((each) => each.id === id)?.waypoints ?? [];
}

/**
 * Where the stretch handle of the unbent line is on the canvas: the middle of its drawn line.
 */
function middleOnScreen(state: HarnessState): Point {
  const path = expectDefined(
    state.connectorPaths().get(LINE),
    "the line drawn",
  );
  const middle = expectDefined(
    pointAlong(walk(path), 0.5) ?? undefined,
    "the line's middle",
  );
  return boardToScreen(state.camera(), { x: middle.x, y: middle.y });
}

/**
 * Selects the line with a click at its middle.
 */
async function selectLine(state: HarnessState): Promise<void> {
  await clickOnCanvas(state.canvas, middleOnScreen(state));
  await waitUntil(
    () => state.connectorSelection().includes(LINE),
    "the line selected",
  );
}

/**
 * Drags the handle at the middle of the selected line off to one side, and checks the line then
 * bends through one waypoint and is drawn through it.
 */
async function pullOut(state: HarnessState): Promise<Point> {
  const from = middleOnScreen(state);
  expectEqual(bentThrough(state).length, 0, "the line starts unbent");
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x + PULL, y: from.y + PULL },
    { steps: 8 },
  );
  await waitUntil(() => bentThrough(state).length === 1, "one waypoint stored");
  const waypoint = expectDefined(bentThrough(state)[0], "the waypoint");
  const drawn = expectDefined(
    state.connectorPaths().get(LINE),
    "the bent line drawn",
  );
  const nearest = Math.min(
    ...drawn.line.map((point) => Math.hypot(point.x - waypoint.x, point.y - waypoint.y)),
  );
  // An elbowed line rounds its corners, so it passes within a few units of the waypoint.
  expectTrue(
    nearest < 12,
    `the line passes through the waypoint (${nearest} away)`,
  );
  return boardToScreen(state.camera(), waypoint);
}

/**
 * Whether every piece between a path's ends and corners runs level or upright; the drawn line
 * rounds its corners, so it is the corners themselves that are read.
 */
function rightAngled(path: ConnectorPath): boolean {
  const points = [path.start, ...path.via, path.end];
  return points.slice(1).every((point, at) => {
    const before = expectDefined(points[at], "a point");
    return Math.abs(point.x - before.x) < 1e-6 ||
      Math.abs(point.y - before.y) < 1e-6;
  });
}

/**
 * Selects the line by a click on the middle of its first inner piece (the piece between its first
 * two corners) and answers that point on the canvas, where the segment handle sits.
 */
async function selectInnerPiece(
  state: HarnessState,
  path: ConnectorPath,
): Promise<Point> {
  const one = expectDefined(path.via[0], "the first corner");
  const two = expectDefined(path.via[1], "the second corner");
  const middle = boardToScreen(state.camera(), {
    x: (one.x + two.x) / 2,
    y: (one.y + two.y) / 2,
  });
  await clickOnCanvas(state.canvas, middle);
  await waitUntil(
    () => state.connectorSelection().includes(ELBOW_LINE),
    "the line selected",
  );
  return middle;
}

/**
 * The inner piece is dragged to within three pixels of the x of the line's own end: it lands on
 * that x exactly, the snap to the line's own points that draws a guide.
 */
export async function snapElbowSegment(): Promise<void> {
  const state = await settledHarness();
  const path = expectDefined(
    state.connectorPaths().get(ELBOW_LINE),
    "the line drawn",
  );
  const from = await selectInnerPiece(state, path);
  const zoom = state.camera().zoom;
  const aim = path.end.x - expectDefined(path.via[0], "a corner").x;
  const to = { x: from.x + (aim - 3 / zoom) * zoom, y: from.y };
  await dragOnCanvas(state.canvas, from, to, { steps: 8 });
  await waitUntil(
    () => bentThrough(state, ELBOW_LINE).length === 2,
    "two waypoints stored for the piece",
  );
  const landed = expectDefined(
    bentThrough(state, ELBOW_LINE)[0],
    "the first corner",
  );
  expectTrue(
    Math.abs(landed.x - path.end.x) < 1e-6,
    `the piece snapped to the end (${landed.x})`,
  );
}

/**
 * The upright middle piece of the elbowed line between Hub and Mover is dragged sideways: the line
 * stays at right angles, both ends of the piece move the same way, the line keeps its number of
 * corners, and a drag that also goes down moves the piece across only.
 */
export async function moveElbowSegment(): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(
    state.connectorPaths().get(ELBOW_LINE),
    "the line drawn",
  );
  const from = await selectInnerPiece(state, before);
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x + SLIDE, y: from.y + 60 },
    { steps: 8 },
  );
  await waitUntil(
    () => bentThrough(state, ELBOW_LINE).length === 2,
    "two waypoints stored for the piece",
  );
  // Both ends of the piece must share an x so it stays upright.
  const [one, two] = bentThrough(state, ELBOW_LINE);
  const first = expectDefined(one, "the first corner");
  const second = expectDefined(two, "the second corner");
  expectTrue(
    Math.abs(first.x - second.x) < 1e-6,
    "the moved piece stays upright",
  );
  const moved = expectDefined(
    state.connectorPaths().get(ELBOW_LINE),
    "the moved line drawn",
  );
  expectTrue(
    rightAngled(moved),
    "every piece of the moved line is level or upright",
  );
  expectEqual(
    moved.via.length,
    before.via.length,
    "the line has the same number of corners",
  );
  const travel = first.x - expectDefined(before.via[0], "a corner").x;
  const zoom = state.camera().zoom;
  expectTrue(
    Math.abs(travel * zoom - SLIDE) < 2,
    `the piece moved with the pointer (${travel})`,
  );
  expectTrue(
    state.connectorSelection().includes(ELBOW_LINE),
    "the line stays selected",
  );
}

/**
 * The line is bent by dragging the handle at its middle, moved by dragging the waypoint's handle,
 * and straightened by pressing the waypoint's handle twice in quick succession.
 */
export async function bendAndStraighten(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  await selectLine(state);
  const placed = await pullOut(state);
  const first = expectDefined(bentThrough(state)[0], "the first waypoint");
  await dragOnCanvas(state.canvas, placed, {
    x: placed.x - 60,
    y: placed.y + 40,
  }, { steps: 6 });
  await waitUntil(() => {
    const moved = bentThrough(state)[0];
    return bentThrough(state).length === 1 && moved !== undefined &&
      moved.x !== first.x;
  }, "the waypoint moved");
  const moved = boardToScreen(
    state.camera(),
    expectDefined(bentThrough(state)[0], "the waypoint"),
  );
  // Two presses on the same handle, a frame or two apart, take the waypoint away.
  await clickOnCanvas(state.canvas, moved);
  await clickOnCanvas(state.canvas, moved);
  await waitUntil(
    () => bentThrough(state).length === 0,
    "the waypoint removed",
  );
  expectTrue(
    state.connectorSelection().includes(LINE),
    "the line stays selected",
  );
  // A drag near the edge scrolls the board by however far it got there, so the view goes back
  // where the story opened, the line still selected (#1386).
  state.setCamera(opened);
}
