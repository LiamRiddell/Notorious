/// <reference lib="dom" />
/**
 * @module
 * Play steps for turned blocks (ADR-0104) on the rotation board: the square turned 45 degrees is
 * hit only inside its turned outline, so a click in the empty corner of the upright box around it
 * takes nothing while a click inside takes it; a marquee over that corner alone takes nothing; the
 * connector to it ends on its turned edge; and its card turns on the screen. The straight
 * rectangle, selected alone, shows the rotate handle off its bottom left corner, and a quarter turn
 * dragged from it with Shift held turns it to exactly 90 degrees, its angle in a pill meanwhile
 * (#97). On the group board, a selection of two shapes, a text block, a sticky and a frame holding
 * a sticky turns together by its box's rotate handle: the shapes and the text turn, every middle
 * turns about the box's, the sticky and the frame stay upright, the frame's sticky goes with the
 * frame, as one change that one Ctrl+Z takes back (#103).
 */
import { boardToScreen, type Point, screenToBoard } from "@notorious/canvas";
import { turnPoint, unturnPoint } from "@notorious/model/blocks";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  GROUP_FRAMED,
  GROUP_TURNING,
  GROUP_UPRIGHT,
  STRAIGHT_SHAPE,
  TURNED_SQUARE,
} from "./rotationFixtures.ts";

/**
 * A board point on the canvas, as the camera shows it now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * How far a board point lies from the turned square's edge, in board units, measured in the
 * square's own frame.
 */
function fromSquareEdge(point: Point): number {
  const local = unturnPoint(point, TURNED_SQUARE, 45);
  const { x, y, w, h } = TURNED_SQUARE;
  const inside = local.x >= x && local.x <= x + w && local.y >= y &&
    local.y <= y + h;
  const toSide = Math.min(
    local.x - x,
    x + w - local.x,
    local.y - y,
    y + h - local.y,
  );
  if (inside) return toSide;
  const dx = Math.max(x - local.x, 0, local.x - (x + w));
  const dy = Math.max(y - local.y, 0, local.y - (y + h));
  return Math.hypot(dx, dy);
}

/**
 * A click just outside the turned square's corner, inside the upright box around it, takes
 * nothing; a marquee over that corner alone takes nothing; a click just inside its top corner
 * takes it. The connector from the sticky ends on its turned edge, and its card is drawn turned.
 */
export async function turnedBlockHitsItsOutline(): Promise<void> {
  const state = await settledHarness();
  const square = expectDefined(
    state.block(TURNED_SQUARE.id),
    "the turned square",
  );
  expectTrue(square.rotation === 45, "the square is stored turned 45 degrees");
  // The upright box runs from -41 to 241; its top left corner is empty board.
  await clickOnCanvas(state.canvas, onScreen(state, { x: -25, y: -25 }));
  expectSameList(
    state.selection(),
    [],
    "the empty corner of the upright box takes no click",
  );
  await dragOnCanvas(
    state.canvas,
    onScreen(state, { x: -40, y: -40 }),
    onScreen(state, { x: 5, y: 5 }),
  );
  expectSameList(
    state.selection(),
    [],
    "a marquee over the empty corner takes nothing",
  );
  // The square's top corner is at 100, -41: just under it is inside.
  await clickOnCanvas(state.canvas, onScreen(state, { x: 100, y: -25 }));
  await waitUntil(
    () => state.selection().includes(TURNED_SQUARE.id),
    "a click inside the turned corner takes the square",
  );
  const path = expectDefined(
    state.connectorPaths().get("line-turned"),
    "the connector's path",
  );
  expectTrue(
    fromSquareEdge(path.end) < 1,
    "the connector ends on the square's turned edge",
  );
  // Close up the card layer draws the square, turned about its middle.
  await waitUntil(() => {
    const card = document.querySelector<HTMLElement>(
      `[data-block="${CSS.escape(TURNED_SQUARE.id)}"]`,
    );
    return card === null || card.style.transform.includes("rotate(45deg)");
  }, "the square's card turned, where the card layer draws it");
}

/**
 * The straight rectangle selected alone shows its rotate handle; a drag from it a quarter turn
 * clockwise about the rectangle's middle, Shift held, turns it to 90 degrees as one change, its
 * angle shown in a pill on the way.
 */
export async function quarterTurnWithShift(): Promise<void> {
  const state = await settledHarness();
  state.select([STRAIGHT_SHAPE.id]);
  await waitUntil(
    () => state.overlay()?.rotateHandle !== undefined,
    "the rotate handle shown",
  );
  const handle = expectDefined(
    state.overlay()?.rotateHandle,
    "the rotate handle",
  );
  const middle = {
    x: STRAIGHT_SHAPE.x + STRAIGHT_SHAPE.w / 2,
    y: STRAIGHT_SHAPE.y + STRAIGHT_SHAPE.h / 2,
  };
  // The point a quarter turn clockwise from the handle about the middle.
  const to = {
    x: middle.x - (handle.y - middle.y),
    y: middle.y + (handle.x - middle.x),
  };
  const labels: string[] = [];
  await dragOnCanvas(
    state.canvas,
    onScreen(state, handle),
    onScreen(state, to),
    {
      shiftKey: true,
      steps: 12,
      onStep: () => {
        const label = state.overlay()?.label?.text;
        if (label !== undefined) labels.push(label);
      },
    },
  );
  await waitUntil(
    () => state.block(STRAIGHT_SHAPE.id)?.rotation === 90,
    "a quarter turn with Shift is exactly 90 degrees",
  );
  expectTrue(
    labels.includes("90°"),
    `the pill read 90° on the way (${labels.join(", ")})`,
  );
  expectTrue(
    labels.every((label) => /^-?\d+°$/.test(label)),
    "every pill reads whole degrees",
  );
}

/**
 * Where a block's middle is drawn now, in board units: the middle of its own box, without the
 * band a frame's name adds, which the turn does not carry about.
 */
function drawnMiddle(state: HarnessState, id: string): Point {
  const box = expectDefined(state.blockBounds(id), `${id} on the canvas`);
  return screenToBoard(state.camera(), {
    x: box.x + box.w / 2,
    y: box.y + box.h / 2,
  });
}

/**
 * Every block of the group board, the frame's sticky last.
 */
const GROUP_BLOCKS = [...GROUP_TURNING, ...GROUP_UPRIGHT, GROUP_FRAMED];

/**
 * The places and angles of the group board's blocks as stored, to compare after an undo.
 */
function storedPlaces(state: HarnessState): string {
  return GROUP_BLOCKS.map((id) => {
    const block = state.block(id);
    return `${id}@${block?.x},${block?.y}:${block?.rotation ?? 0}`;
  }).join(" ");
}

/**
 * Checks that each outermost block's middle turned a quarter about the box's `middle` from where
 * it was `before`, and that the frame's sticky moved as far as its frame.
 */
function expectQuarterTurned(
  state: HarnessState,
  before: ReadonlyMap<string, Point>,
  middle: Point,
): void {
  // Every outermost block's middle must be where a quarter turn about the box's middle puts it.
  for (const id of [...GROUP_TURNING, ...GROUP_UPRIGHT]) {
    const expected = turnPoint(expectDefined(before.get(id), id), middle, 90);
    const now = drawnMiddle(state, id);
    expectNear(now.x, expected.x, 1.5, `${id}'s middle across`);
    expectNear(now.y, expected.y, 1.5, `${id}'s middle down`);
  }
  // The frame's sticky keeps its offset from the frame, so it moved with it.
  const frame = GROUP_UPRIGHT[1] ?? "";
  const frameBefore = expectDefined(before.get(frame), "the frame before");
  const framedBefore = expectDefined(
    before.get(GROUP_FRAMED),
    "the frame's sticky before",
  );
  const frameNow = drawnMiddle(state, frame);
  const framedNow = drawnMiddle(state, GROUP_FRAMED);
  const across = framedBefore.x - frameBefore.x;
  const down = framedBefore.y - frameBefore.y;
  expectNear(
    framedNow.x - frameNow.x,
    across,
    1,
    "the sticky across its frame",
  );
  expectNear(framedNow.y - frameNow.y, down, 1, "the sticky down its frame");
  expectEqual(
    state.block(GROUP_FRAMED)?.parent,
    frame,
    "the sticky still in its frame",
  );
}

/**
 * How far the selection's lines sit outside the blocks, in screen pixels: the kit's
 * `selection-offset-outset` when any selected kind draws its line outset, else none (ADR-0418).
 */
function selectionOutset(state: HarnessState): number {
  if (!(state.overlay()?.outlines ?? []).some((outline) => outline.outset)) return 0;
  const pixels = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--selection-offset-outset"),
  );
  return Number.isFinite(pixels) ? pixels : 0;
}

/**
 * The whole group board selected shows one rotate handle off its box's bottom left corner; a
 * quarter turn dragged from it with Shift held turns the shapes and the text block to 90 degrees
 * and carries every middle a quarter turn about the box's middle, the sticky and the frame upright
 * and the frame's sticky with the frame, as one change; one Ctrl+Z puts it all back.
 */
export async function groupQuarterTurn(): Promise<void> {
  const state = await settledHarness();
  const stored = storedPlaces(state);
  state.select(GROUP_BLOCKS);
  await waitUntil(
    () => state.overlay()?.rotateHandle !== undefined,
    "the box's rotate handle",
  );
  const handle = expectDefined(
    state.overlay()?.rotateHandle,
    "the rotate handle",
  );
  const box = expectDefined(
    state.overlay()?.box ?? undefined,
    "the selection's box",
  );
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  // The group holds a sticky and shapes, outset kinds, so its handles sit `selection-offset-outset`
  // out round every line, and the rotate handle 16 more off that corner (ADR-0418, `selectionSummary`).
  expectNear(
    handle.x,
    box.x - (16 + selectionOutset(state)) / state.camera().zoom,
    0.5,
    "the handle left of the box",
  );
  const before = new Map(
    GROUP_BLOCKS.map((id) => [id, drawnMiddle(state, id)]),
  );
  const logged = state.log().length;
  // The point a quarter turn clockwise from the handle about the box's middle.
  const to = turnPoint(handle, middle, 90);
  await dragOnCanvas(
    state.canvas,
    onScreen(state, handle),
    onScreen(state, to),
    {
      shiftKey: true,
      steps: 12,
    },
  );
  await waitUntil(
    () => GROUP_TURNING.every((id) => state.block(id)?.rotation === 90),
    "the shapes and the text block turned to 90 degrees",
  );
  for (const id of [...GROUP_UPRIGHT, GROUP_FRAMED]) {
    expectEqual(state.block(id)?.rotation ?? 0, 0, `${id} kept upright`);
  }
  expectQuarterTurned(state, before, middle);
  // One change: the moves and the turns in one run.
  const runs = state.log().slice(logged).flatMap((entry) => entry.kind === "run" ? [entry] : []);
  expectEqual(runs.length, 1, "the runs the turn made");
  const commands = runs[0]?.commands ?? [];
  expectTrue(commands.includes("board.block.move"), "the turn moved blocks");
  expectTrue(commands.includes("board.block.rotate"), "the turn turned blocks");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => storedPlaces(state) === stored,
    "one Ctrl+Z put every block back",
  );
}
