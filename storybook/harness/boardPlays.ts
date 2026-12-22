/// <reference lib="dom" />
/**
 * @module
 * The board stories' play steps: each performs one real interaction on the canvas through
 * gestures.ts and checks its outcome from the harness's state (assertions.ts). Dragging a card
 * moves it by the dragged distance divided by the zoom; a middle button drag pans the camera
 * by the same rule; Ctrl and the wheel zoom about the pointer; a click on the empty board
 * clears the selection. Stories compose them; later stories add their own beside them.
 */
import { type Camera, overlaps, type Point, screenToBoard } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import {
  animationFrames,
  clickOnCanvas,
  dragOnCanvas,
  waitForSteadyCamera,
  wheelOnCanvas,
} from "./gestures.ts";
import { type HarnessState, waitForHarness } from "./harnessState.ts";
import { waitForList, waitUntil } from "./editSteps.ts";

/**
 * How long a pan's pointer rests before it lets go, in milliseconds: the pan inertia's hold is
 * 50 ms (#1728), past which a pan is not thrown.
 */
const PAN_REST_MS = 120;

/**
 * The harness once its scene is up and its camera has settled.
 */
export async function settledHarness(): Promise<HarnessState> {
  const state = await waitForHarness(globalThis);
  await waitForSteadyCamera(() => state.camera());
  return state;
}

/**
 * Shows `camera`, a zoom just under the kit cards' level, with the scene drawing the cards: the
 * card layer keeps drawing them down to 90% of its zoom once it does (#159), so the camera goes
 * below that first and comes back up, as a zoom in from far out would.
 */
export async function showUnderTheCards(
  state: HarnessState,
  camera: Camera,
): Promise<void> {
  state.setCamera({ ...camera, zoom: camera.zoom * 0.8 });
  await animationFrames(2);
  state.setCamera(camera);
}

/**
 * The middle of the canvas, in canvas pixels.
 */
function canvasMiddle(state: HarnessState): Point {
  return { x: state.canvas.clientWidth / 2, y: state.canvas.clientHeight / 2 };
}

/**
 * The block, other than a frame, whose middle is nearest the middle of the canvas; with
 * `avoid`, one that neither is that block nor overlaps it, so a click on it hits only it.
 */
export function blockNearMiddle(state: HarnessState, avoid?: string): string {
  const middle = canvasMiddle(state);
  const avoided = avoid === undefined ? undefined : state.block(avoid);
  let best: { id: string; distance: number } | undefined;
  for (const block of state.blocks()) {
    // A container's inside is board, so a press in its middle would not take it.
    if (blockDefinition(block.kind)?.layer !== "card") continue;
    if (
      avoided !== undefined &&
      (block.id === avoided.id || overlaps(block, avoided))
    ) continue;
    const at = state.blockOnScreen(block.id);
    if (at === undefined) continue;
    const distance = Math.hypot(at.x - middle.x, at.y - middle.y);
    if (best === undefined || distance < best.distance) {
      best = { id: block.id, distance };
    }
  }
  return expectDefined(best, "a card on the board").id;
}

/**
 * Drags a card by a distance on screen and checks the fake board moved the one block the press
 * took by that distance divided by the zoom, and that the drag selected it. The press takes the
 * block in front at the card's middle: on a board of turned shapes a neighbor's turned corner can
 * lie over it, so the block that moved is read from the board, and it is `id` wherever no block
 * overlaps it.
 */
export async function dragCardMovesIt(
  id: string,
  distance: Point = { x: 120, y: 80 },
): Promise<void> {
  const state = await settledHarness();
  const zoom = state.camera().zoom;
  expectDefined(state.block(id), `the block ${id}`);
  const from = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  const placed = new Map(state.blocks().map((block) => [block.id, { x: block.x, y: block.y }]));
  // Ctrl turns snapping off, so the card follows the pointer exactly; snapping has its own story.
  const to = { x: from.x + distance.x, y: from.y + distance.y };
  await dragOnCanvas(state.canvas, from, to, { ctrlKey: true });
  const moved = state.blocks().filter((block) => {
    const was = placed.get(block.id);
    return was !== undefined && (was.x !== block.x || was.y !== block.y);
  });
  expectTrue(moved.length === 1, `one block moved by the drag (${moved.length} did)`);
  const after = expectDefined(moved[0], "the block the drag moved");
  const before = expectDefined(placed.get(after.id), `${after.id} before the drag`);
  // The scene rounds a dropped position to whole board units.
  expectNear(after.x, before.x + distance.x / zoom, 1, `${after.id}'s x after the drag`);
  expectNear(after.y, before.y + distance.y / zoom, 1, `${after.id}'s y after the drag`);
  expectTrue(state.selection().includes(after.id), `the drag to select ${after.id}`);
}

/**
 * Drags with the middle button and checks the camera moved by the dragged distance divided by
 * the zoom, at the same zoom.
 */
export async function middleDragPansCamera(
  distance: Point = { x: -150, y: 90 },
): Promise<void> {
  const state = await settledHarness();
  const before = state.camera();
  const from = canvasMiddle(state);
  const to = { x: from.x + distance.x, y: from.y + distance.y };
  // The pointer rests before it lets go, so the pan is not thrown (#1728).
  await dragOnCanvas(state.canvas, from, to, { button: 1, restMs: PAN_REST_MS });
  const after = await waitForSteadyCamera(() => state.camera());
  expectNear(after.zoom, before.zoom, 1e-9, "the zoom after a pan");
  expectNear(
    after.x,
    before.x - distance.x / before.zoom,
    0.5,
    "the camera's x after the pan",
  );
  expectNear(
    after.y,
    before.y - distance.y / before.zoom,
    0.5,
    "the camera's y after the pan",
  );
}

/**
 * Turns the wheel with Ctrl at a point and checks the zoom went the right way while the board
 * point under the pointer stayed under it.
 */
export async function ctrlWheelZoomsAboutPointer(
  direction: "in" | "out" = "in",
): Promise<void> {
  const state = await settledHarness();
  const before = state.camera();
  const at = {
    x: state.canvas.clientWidth * 0.4,
    y: state.canvas.clientHeight * 0.45,
  };
  const anchor = screenToBoard(before, at);
  await wheelOnCanvas(state.canvas, at, direction === "in" ? -120 : 120, {
    ctrlKey: true,
  });
  const after = await waitForSteadyCamera(() => state.camera());
  const zoomed = direction === "in" ? after.zoom > before.zoom : after.zoom < before.zoom;
  expectTrue(
    zoomed,
    `Ctrl and the wheel to zoom ${direction} from ${before.zoom}`,
  );
  const still = screenToBoard(after, at);
  // Half a screen pixel, in board units at the new zoom.
  const tolerance = 0.5 / after.zoom;
  expectNear(
    still.x,
    anchor.x,
    tolerance,
    "the board x under the pointer after zooming",
  );
  expectNear(
    still.y,
    anchor.y,
    tolerance,
    "the board y under the pointer after zooming",
  );
}

/**
 * Pans with the middle button until the board's top left corner is in the middle of the
 * canvas, as a person would to find empty board on a board that fills the screen, and answers
 * a point on the empty board then.
 */
export async function revealEmptyBoard(
  state: HarnessState,
): Promise<Point | undefined> {
  const blocks = state.blocks();
  if (blocks.length === 0) return state.emptyPoint();
  const corner = {
    x: Math.min(...blocks.map((block) => block.x)),
    y: Math.min(...blocks.map((block) => block.y)),
  };
  const camera = state.camera();
  const from = canvasMiddle(state);
  // The corner's screen point is moved onto the middle: the drag is from where it is to there.
  const at = {
    x: (corner.x - camera.x) * camera.zoom,
    y: (corner.y - camera.y) * camera.zoom,
  };
  const to = { x: from.x + (from.x - at.x), y: from.y + (from.y - at.y) };
  await dragOnCanvas(state.canvas, from, to, { button: 1, restMs: PAN_REST_MS });
  await waitForSteadyCamera(() => state.camera());
  return state.emptyPoint();
}

/**
 * Selects a card with a click, then clicks the empty board and checks the selection is empty,
 * in the scene and as the fake board was told.
 */
export async function clickEmptyBoardClearsSelection(
  id: string,
): Promise<void> {
  const state = await settledHarness();
  // First a selection to clear: a click on the card selects it alone.
  const card = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await clickOnCanvas(state.canvas, card);
  // The press takes the block in front at the card's middle: `id`, unless on a board of turned
  // shapes another's corner lies over it, so what counts is one block selected alone.
  await waitUntil(
    () => state.selection().length === 1,
    "one block selected alone after clicking a card",
  );
  const empty = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "a point on the empty board",
  );
  await clickOnCanvas(state.canvas, empty);
  await waitForList(
    () => state.selection(),
    [],
    "the selection after clicking the empty board",
  );
  const told = [...state.log()].reverse().find((event) => event.kind === "select");
  if (told?.kind !== "select" || told.ids.length !== 0) {
    throw new StoryCheckError(
      "expected the fake board to be told the selection is empty",
    );
  }
}

/**
 * Checks who draws the cards at the zoom now: the kit's cards, or the scene on the GPU.
 */
export async function expectCardsDrawnBy(
  drawer: "kit" | "scene",
): Promise<Camera> {
  const state = await settledHarness();
  const camera = state.camera();
  const kit = state.kitCardsDrawn();
  expectTrue(
    drawer === "kit" ? kit : !kit,
    `the ${drawer === "kit" ? "kit's cards" : "scene"} to draw the cards at ${camera.zoom}`,
  );
  return camera;
}

/**
 * Selects through the selection commands, as a key, a menu row and an agent do (#50, ADR-0101),
 * and checks the overlay draws what was selected: two cards set, one taken away, everything the
 * board shows with Select all, then nothing.
 */
export async function selectingThroughCommandsShowsIt(): Promise<void> {
  const state = await settledHarness();
  const first = blockNearMiddle(state);
  const second = blockNearMiddle(state, first);
  // Two cards set, an id not on the board left out.
  state.run("board.selection.set", {
    ids: [first, second, "not-on-the-board"],
  });
  await waitForList(
    () => state.selection(),
    [first, second],
    "the selection the command set",
  );
  await waitUntil(
    () => state.overlay()?.outlines.length === 2 && state.overlay()?.box !== null,
    "an outline on each of the two cards and a box around them",
  );
  // One taken away.
  state.run("board.selection.remove", { ids: [second] });
  await waitForList(
    () => state.selection(),
    [first],
    "the selection after one was removed",
  );
  await waitUntil(
    () => state.overlay()?.outlines.length === 1,
    "one outline once one card was taken out",
  );
  // Everything not locked, whatever is selected (a block in a frame selects the frame's own first),
  // then nothing.
  state.run("board.selection.all", { whole: true });
  const shown = state.blocks().filter((block) => !block.locked).length;
  await waitUntil(
    () => state.selection().length === shown,
    `every one of the ${shown} blocks shown selected`,
  );
  state.run("board.selection.clear", {});
  await waitForList(
    () => state.selection(),
    [],
    "the selection after clearing it",
  );
  await waitUntil(
    () => state.overlay()?.outlines.length === 0 && state.overlay()?.box === null,
    "no outline and no box once nothing is selected",
  );
}

/**
 * The pointer leaves the board and the hover it left behind clears, so a picture taken after a
 * play that ends with the pointer parked on a card shows the board and not the card's hover
 * chrome (the outline, the connector dots and the pills over it).
 */
export async function pointerLeavesTheBoard(): Promise<void> {
  const state = await settledHarness();
  state.canvas.dispatchEvent(
    new PointerEvent("pointerleave", { bubbles: false, pointerType: "mouse" }),
  );
  await waitUntil(
    () => state.overlay()?.hover === null,
    "the hover cleared after the pointer left",
  );
  await animationFrames(2);
}
