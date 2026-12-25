/// <reference lib="dom" />
/**
 * @module
 * Play steps for the lines round a block that follow its true edge (#1825): the hover line and
 * the selection line round the nine basic outlines that are not boxes and round a stroke, the
 * find ring round a rhombus and a stored can, and a collaborator's and an agent's selection
 * (ADR-0689), read from the overlay's own pixels. The overlay hands the line its outline
 * (`ring`); each play picks a place on that outline away from the dots and handles at the box's
 * corners and middles, works out where the line must be there (on the edge, half its width inside it, for a hover line;
 * `selection-offset-outset` outside it for a selection line, and outside a thin stroke's ink for
 * both) and reads the overlay's pixels round it. A line drawn along the box instead would miss
 * that place, and a box's own line would show where the outline's does not.
 */
import { SIZE } from "@notorious/ui";
import { handleCenter, PEER_RING_GAP, type Point, type ScenePeer } from "@notorious/canvas";
import type { HarnessState } from "./harnessState.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { openBar, typeQuery } from "./findPlays.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  hoverOnCanvas,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";
import { keyOnFocus } from "./railPlays.ts";
import { overlayPixel, overlaySettled } from "./selectionPlays.ts";

/**
 * How opaque a pixel of a one pixel line that falls between two rows still is: the half it gets
 * from each, with room for the antialiasing of a slanted edge.
 */
const SEEN = 60;

/**
 * How far along a box's line from its corner to look for it, in pixels: past the handle there.
 */
const NEAR_CORNER = 12;

/**
 * The middle of a box.
 */
function middleOf(box: { readonly x: number; readonly y: number; w: number; h: number }): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/**
 * A point turned `degrees` clockwise about `middle`, as the overlay turns a turned block's line.
 */
function turnedAbout(at: Point, middle: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  const [x, y] = [at.x - middle.x, at.y - middle.y];
  return {
    x: middle.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: middle.y + x * Math.sin(angle) + y * Math.cos(angle),
  };
}

/**
 * The block's box on screen.
 */
function boxOf(state: HarnessState, id: string) {
  return expectDefined(state.blockBounds(id), `${id}'s bounds on screen`);
}

/**
 * The most opaque pixel in the three by three round `at`, so a line a fraction of a pixel off is
 * still found.
 */
function strongestNear(state: HarnessState, at: Point): number {
  let strongest = 0;
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      strongest = Math.max(strongest, overlayPixel(state, { x: at.x + dx, y: at.y + dy })[3]);
    }
  }
  return strongest;
}

/**
 * Where on the outline to look and which way is out: the middle of the edge whose middle is
 * farthest from the eight places the box's dots and handles sit, with its outward unit normal, in
 * screen pixels. The outline is the points `ring`, in the block's own coordinates, under `box` at
 * `zoom`.
 */
function placeOnRing(
  ring: readonly number[],
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  zoom: number,
): { readonly at: Point; readonly out: Point } {
  const count = ring.length / 2;
  const to = (index: number): Point => ({
    x: box.x + (ring[(index % count) * 2] ?? 0) * zoom,
    y: box.y + (ring[(index % count) * 2 + 1] ?? 0) * zoom,
  });
  // The direction the polygon runs, from its area, as the overlay reads it.
  let twice = 0;
  for (let index = 0; index < count; index++) {
    const here = to(index);
    const next = to(index + 1);
    twice += here.x * next.y - next.x * here.y;
  }
  const direction = twice >= 0 ? 1 : -1;
  const crowded = [0, 0.5, 1].flatMap((across) =>
    [0, 0.5, 1].flatMap((down) =>
      across === 0.5 && down === 0.5 ? [] : [{ x: box.x + box.w * across, y: box.y + box.h * down }]
    )
  );
  let best: { at: Point; out: Point; room: number } | null = null;
  for (let index = 0; index < count; index++) {
    const from = to(index);
    const next = to(index + 1);
    const length = Math.hypot(next.x - from.x, next.y - from.y);
    if (length < 2) continue;
    const at = { x: (from.x + next.x) / 2, y: (from.y + next.y) / 2 };
    const room = Math.min(...crowded.map((spot) => Math.hypot(spot.x - at.x, spot.y - at.y)));
    if (best === null || room > best.room) {
      const out = {
        x: (direction * (next.y - from.y)) / length,
        y: (-direction * (next.x - from.x)) / length,
      };
      best = { at, out, room };
    }
  }
  return expectDefined(best ?? undefined, "an edge of the outline long enough to look at");
}

/**
 * Checks the overlay draws a line `offset` pixels outward of the outline `ring` (negative for
 * inward) at a place on it clear of the dots and handles, `turn` degrees about the box's middle for
 * a turned block. Answers that place, so a later step can check the line has left it.
 */
function expectLineOnRing(
  state: HarnessState,
  id: string,
  ring: readonly number[] | undefined,
  offset: number,
  what: string,
  turn = 0,
): Point {
  expectTrue(
    ring !== undefined && ring.length >= 6,
    `${id}'s ${what} to carry its outline, not ${ring?.length ?? 0} numbers`,
  );
  const box = boxOf(state, id);
  const { at, out } = placeOnRing(ring ?? [], box, state.camera().zoom);
  const line = turnedAbout(
    { x: at.x + out.x * offset, y: at.y + out.y * offset },
    middleOf(box),
    turn,
  );
  const alpha = strongestNear(state, line);
  expectTrue(
    alpha > SEEN,
    `${id}'s ${what} to lie ${offset} pixels out of its outline at ${line.x.toFixed(1)}, ${
      line.y.toFixed(1)
    }, not alpha ${alpha}`,
  );
  return line;
}

/**
 * Checks the overlay draws nothing round `at`, where `what` was or would be.
 */
function expectClearAt(state: HarnessState, at: Point, what: string): void {
  const alpha = strongestNear(state, at);
  expectTrue(
    alpha < 16,
    `${what} not drawn at ${at.x.toFixed(1)}, ${at.y.toFixed(1)}, not alpha ${alpha}`,
  );
}

/**
 * Two places on the line a box drawn `outset` pixels out of the block would have, `NEAR_CORNER`
 * pixels along its top and its left from the top left corner: clear of the handle on the corner,
 * and far from the line of any outline cut in from that corner.
 */
function boxLinePlaces(state: HarnessState, id: string, outset: number, turn = 0): Point[] {
  const box = boxOf(state, id);
  const [left, top] = [box.x - outset + 0.5, box.y - outset + 0.5];
  return [{ x: left + NEAR_CORNER, y: top }, { x: left, y: top + NEAR_CORNER }]
    .map((at) => turnedAbout(at, middleOf(box), turn));
}

/**
 * Checks no line is drawn along the block's box, `outset` pixels out of it.
 */
function expectNoBoxLine(state: HarnessState, id: string, outset: number, turn = 0): void {
  for (const at of boxLinePlaces(state, id, outset, turn)) {
    expectClearAt(state, at, `a line round ${id}'s box`);
  }
}

/**
 * Checks no pixel of the overlay is drawn on the box's left side a quarter of the way down, where
 * a box's own line would be (`inset` pixels out of it): an outline that is not a box is a few
 * pixels or more in from the box there, so a line round it is not at the box's line.
 */
function expectBoxSideClear(state: HarnessState, id: string, inset: number): void {
  const box = boxOf(state, id);
  const alpha = strongestNear(state, { x: box.x - inset + 0.5, y: box.y + box.h / 4 });
  expectTrue(alpha < 16, `${id}'s box side to be clear of the line, not alpha ${alpha}`);
}

/**
 * Moves the pointer onto `at` and waits until the overlay's hover line follows a ring.
 */
async function hoverUntilRing(state: HarnessState, id: string, at: Point): Promise<void> {
  await hoverOnCanvas(state.canvas, at);
  await waitUntil(
    () => state.overlay()?.hover?.ring !== undefined,
    `the hover line of ${id} to follow its outline`,
  );
  await overlaySettled(state);
}

/**
 * Hovers each outline in turn and checks the line follows it: the overlay's hover carries the
 * outline, the line is on the edge there, and the box's own side is clear.
 */
export async function hoverFollowsTheOutlines(ids: readonly string[]): Promise<void> {
  const state = await settledHarness();
  for (const id of ids) {
    const box = boxOf(state, id);
    await hoverUntilRing(state, id, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
    // The line runs half its one pixel inside the edge.
    expectLineOnRing(state, id, state.overlay()?.hover?.ring?.points, -0.5, "hover line");
    expectBoxSideClear(state, id, 0);
    // The pointer leaves, so the next outline starts from nothing; the last stays hovered for the picture.
    if (id === ids.at(-1)) break;
    await hoverOnCanvas(state.canvas, { x: 2, y: 2 });
    await waitUntil(
      () => (state.overlay()?.hover ?? null) === null,
      `the hover line of ${id} to go`,
    );
  }
}

/**
 * Checks the four corner handles sit square on the block's box, `selection-offset-outset` pixels
 * out of its corners and within a pixel of there, however the outline runs between them, and that
 * each is drawn there, a filled dot.
 */
function expectHandlesOnTheBox(state: HarnessState, id: string): void {
  const block = expectDefined(state.block(id), `the block ${id}`);
  const zoom = state.camera().zoom;
  const out = SIZE["selection-offset-outset"] / zoom;
  const [left, top] = [block.x - out, block.y - out];
  const [right, bottom] = [block.x + block.w + out, block.y + block.h + out];
  const corners = { nw: [left, top], ne: [right, top], se: [right, bottom], sw: [left, bottom] };
  for (const [handle, [x = 0, y = 0]] of Object.entries(corners)) {
    const at = expectDefined(
      state.overlay()?.handles.find((point) => point.handle === handle),
      `${id}'s ${handle} handle`,
    );
    expectTrue(
      Math.abs(at.x - x) * zoom <= 1 && Math.abs(at.y - y) * zoom <= 1,
      `${id}'s ${handle} handle at its box's corner ${x}, ${y}, not ${at.x}, ${at.y}`,
    );
    const drawn = overlayPixel(state, handleCenter(state.camera(), at))[3];
    expectTrue(drawn > 200, `${id}'s ${handle} handle drawn at its place, not alpha ${drawn}`);
  }
}

/**
 * Selects each outline alone and checks the line follows it: the overlay's selection carries the
 * outline, the line is `selection-offset-outset` outside the edge there with none round its box,
 * and the four corner handles stay square on that box.
 */
export async function selectionFollowsTheOutlines(ids: readonly string[]): Promise<void> {
  const state = await settledHarness();
  const outset = SIZE["selection-offset-outset"];
  for (const id of ids) {
    const box = boxOf(state, id);
    await clickOnCanvas(state.canvas, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
    await waitUntil(
      () => state.overlay()?.outlines[0]?.ring !== undefined,
      `the selection line of ${id} to follow its outline`,
    );
    await overlaySettled(state);
    expectLineOnRing(
      state,
      id,
      state.overlay()?.outlines[0]?.ring?.points,
      outset - 0.5,
      "selection line",
    );
    expectNoBoxLine(state, id, outset);
    expectHandlesOnTheBox(state, id);
    // The last stays selected for the picture.
    if (id === ids.at(-1)) break;
    state.select([]);
    await animationFrames(2);
  }
}

/**
 * Hovers the middle of a straight stroke and checks its line lies outside its ink, along the
 * ink's own outline.
 */
export async function hoverFollowsTheInk(id: string): Promise<void> {
  const state = await settledHarness();
  const box = boxOf(state, id);
  await hoverUntilRing(state, id, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
  expectLineOnRing(
    state,
    id,
    state.overlay()?.hover?.ring?.points,
    SIZE["selection-offset-outset"] - 0.5,
    "hover line",
  );
}

/**
 * Selects a stroke and checks its line follows the ink's outline, `selection-offset-outset`
 * outside it, and not the box it is kept in.
 */
export async function selectionFollowsTheInk(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await waitUntil(
    () => state.overlay()?.outlines[0]?.ring !== undefined,
    `the selection line of ${id} to follow its ink`,
  );
  await overlaySettled(state);
  expectLineOnRing(
    state,
    id,
    state.overlay()?.outlines[0]?.ring?.points,
    SIZE["selection-offset-outset"] - 0.5,
    "selection line",
  );
}

/**
 * Hovers the empty corner of the oval's box and checks no hover line is drawn, then its middle,
 * where the line follows its outline, then the corner again, where the line goes, and ends on the
 * middle for the picture.
 */
export async function hoverInAnOvalsCornerDrawsNoLine(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-circle";
  const box = boxOf(state, id);
  // A twentieth of the box in from its corner: inside the box, outside the oval.
  const corner = { x: box.x + box.w / 20, y: box.y + box.h / 20 };
  await hoverOnCanvas(state.canvas, corner);
  await animationFrames(4);
  expectEqual(state.overlay()?.hover ?? null, null, "the hover line in the oval's empty corner");
  await hoverUntilRing(state, id, middleOf(box));
  const ring = state.overlay()?.hover?.ring?.points;
  const line = expectLineOnRing(state, id, ring, -0.5, "hover line");
  await hoverOnCanvas(state.canvas, corner);
  await waitUntil(
    () => (state.overlay()?.hover ?? null) === null,
    "the hover line gone once the pointer is in the oval's empty corner",
  );
  await animationFrames(2);
  expectClearAt(state, line, "the oval's last hover line");
  await hoverUntilRing(state, id, middleOf(box));
}

/**
 * The size of the large oval, and the angles along its edge the plays read, in degrees either side
 * of its lower right, half a degree apart: some 400 pixels of its edge at 400%.
 */
const LARGE_OVAL = 1_000;
const LARGE_ANGLES = Array.from({ length: 25 }, (_, index) => 39 + index / 2);

/**
 * Checks each path the oval's card draws, its fill and its border, is a circle of its own size
 * everywhere, to within a pixel on screen at `zoom`: a flat edge cut into it lies further in.
 */
function expectCardDrawnRound(id: string, zoom: number): void {
  const paths = document.querySelectorAll<SVGPathElement>(
    `[data-block="${CSS.escape(id)}"] svg[data-outline="shown"] path`,
  );
  expectEqual(paths.length, 2, "the large oval's fill and border drawn by its card");
  for (const path of paths) {
    const drawn = path.getBBox();
    const middle = middleOf({ x: drawn.x, y: drawn.y, w: drawn.width, h: drawn.height });
    expectTrue(Math.abs(drawn.width - LARGE_OVAL) < 10, `the oval at its size, not ${drawn.width}`);
    // Half a degree a step, finer than the chords a cut curve would have.
    const length = path.getTotalLength();
    let furthest = 0;
    for (let step = 0; step < 720; step++) {
      const at = path.getPointAtLength((length * step) / 720);
      const off = Math.abs(Math.hypot(at.x - middle.x, at.y - middle.y) - drawn.width / 2);
      furthest = Math.max(furthest, off * zoom);
    }
    expectTrue(furthest < 1, `the oval drawn round, not ${furthest.toFixed(2)} pixels off`);
  }
}

/**
 * Makes the oval 1,000 by 1,000, shows its lower right edge at 400% and hovers inside it: its card
 * draws it round with no flat edge, and the hover line runs along the true curve all the way.
 */
export async function aLargeOvalStaysSmoothAt400(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-circle";
  const zoom = 4;
  // Clear of the other shapes on the board.
  const place = { x: 4_000, y: 4_000 };
  state.run("board.block.move", { id, ...place });
  state.run("board.block.resize", { id, w: LARGE_OVAL, h: LARGE_OVAL });
  await waitUntil(() => state.block(id)?.w === LARGE_OVAL, "the oval at its large size");
  // The edge's lower right point in the middle of the screen.
  const radius = LARGE_OVAL / 2;
  const canvas = { x: state.canvas.clientWidth / 2, y: state.canvas.clientHeight / 2 };
  const edge = radius + radius * Math.SQRT1_2;
  state.setCamera({
    x: place.x + edge - canvas.x / zoom,
    y: place.y + edge - canvas.y / zoom,
    zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => document.querySelector(`[data-block="${id}"] svg[data-outline="shown"]`) !== null,
    "the large oval's card drawn",
  );
  expectCardDrawnRound(id, zoom);
  // The hover line, read where a true circle's would be and not where the ring says it is.
  await hoverUntilRing(state, id, { x: canvas.x - 60, y: canvas.y - 60 });
  const middle = middleOf(boxOf(state, id));
  for (const degrees of LARGE_ANGLES) {
    const angle = (degrees * Math.PI) / 180;
    const out = radius * zoom - 0.5;
    const at = { x: middle.x + out * Math.cos(angle), y: middle.y + out * Math.sin(angle) };
    const alpha = strongestNear(state, at);
    expectTrue(
      alpha > SEEN,
      `the large oval's hover line on its curve at ${degrees} degrees, not alpha ${alpha}`,
    );
  }
}

/**
 * The lowest point of an outline, in the block's own coordinates.
 */
function lowestOf(ring: readonly number[] | undefined): Point {
  let lowest = { x: 0, y: Number.NEGATIVE_INFINITY };
  for (let index = 0; index + 1 < (ring?.length ?? 0); index += 2) {
    const y = ring?.[index + 1] ?? 0;
    if (y > lowest.y) lowest = { x: ring?.[index] ?? 0, y };
  }
  return lowest;
}

/**
 * The corners of a shape's fill where its card draws them on the canvas, in canvas pixels, read
 * from the page: turned and flipped as a person sees them. For an outline of straight edges.
 */
function cornersDrawn(state: HarnessState, id: string): Point[] {
  const path = expectDefined(
    document.querySelector<SVGPathElement>(
      `[data-block="${CSS.escape(id)}"] svg[data-outline="shown"] path`,
    ) ?? undefined,
    `the outline ${id}'s card draws`,
  );
  const toPage = expectDefined(path.getScreenCTM() ?? undefined, `where ${id} is on the page`);
  const canvas = state.canvas.getBoundingClientRect();
  const numbers = (path.getAttribute("d") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
  const corners: Point[] = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    const at = new DOMPoint(numbers[index], numbers[index + 1]).matrixTransform(toPage);
    corners.push({ x: at.x - canvas.x, y: at.y - canvas.y });
  }
  return corners;
}

/**
 * Flips the triangle top to bottom, turns it 45 degrees and hovers it: the hover line carries
 * the flipped outline, its point at the bottom middle, and is drawn along the edge of the triangle
 * as its card draws it, with none round its box.
 */
export async function hoverFollowsATurnedFlippedTriangle(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-triangle";
  const box = boxOf(state, id);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  await hoverUntilRing(state, id, middle);
  const upright = state.overlay()?.hover?.ring?.points;
  // Flipped first: a flip turns a block's angle to its negative (ADR-0218).
  state.run("board.block.flip", { ids: [id], axis: "vertical" });
  state.run("board.block.rotate", { ids: [id], rotation: 45 });
  await hoverOnCanvas(state.canvas, { x: middle.x + 1, y: middle.y });
  await waitUntil(
    () => {
      const hover = state.overlay()?.hover;
      return hover?.turn === 45 && hover.ring !== undefined && hover.ring.points !== upright;
    },
    "the hover line of the turned, flipped triangle to follow its outline",
  );
  await overlaySettled(state);
  const flipped = state.overlay()?.hover?.ring?.points;
  expectEqual(flipped?.length, 6, "the three corners of the triangle");
  const zoom = state.camera().zoom;
  const point = lowestOf(flipped);
  expectTrue(
    Math.abs(point.x * zoom - box.w / 2) < 1 && Math.abs(point.y * zoom - box.h) < 1,
    `the flipped triangle's point at its bottom middle, not ${point.x}, ${point.y}`,
  );
  await animationFrames(2);
  const drawn = cornersDrawn(state, id);
  expectEqual(drawn.length, 3, "the corners of the triangle its card draws");
  for (let index = 0; index < 3; index++) {
    const corner = turnedAbout(
      {
        x: box.x + (flipped?.[index * 2] ?? 0) * zoom,
        y: box.y + (flipped?.[index * 2 + 1] ?? 0) * zoom,
      },
      middle,
      45,
    );
    const nearest = Math.min(...drawn.map((at) => Math.hypot(at.x - corner.x, at.y - corner.y)));
    expectTrue(
      nearest < 1,
      `the line's corner on one the card draws, not ${nearest.toFixed(1)} pixels from it`,
    );
  }
  expectLineOnRing(state, id, flipped, -0.5, "hover line", 45);
  // Flipped, its top corners are the box's own and its bottom ones are empty.
  const foot = { x: box.x + NEAR_CORNER, y: box.y + box.h - 0.5 };
  expectClearAt(state, turnedAbout(foot, middle, 45), "a line round the triangle's box");
}

/**
 * The find rings the overlay draws that follow an outline of more than `over` numbers.
 */
function foundOnOutlines(state: HarnessState, over: number): number {
  return (state.overlay()?.found ?? []).filter((ring) => (ring.ring?.points.length ?? 0) > over)
    .length;
}

/**
 * What Find rings now, for a failure: each ring's place and how many numbers its edge holds.
 */
function foundSummary(state: HarnessState): string {
  const rings = (state.overlay()?.found ?? []).map((ring) =>
    `${Math.round(ring.rect.x)},${Math.round(ring.rect.y)}:${ring.ring?.points.length ?? "box"}`
  );
  return `[${rings.join(" ")}], ${document.querySelector("[data-find-count]")?.textContent}`;
}

/**
 * Finds the rhombus and then the stored can by their words: each match's ring follows its
 * outline, the rhombus's four corners and the can's curved rims, and the rhombus's ring lies
 * outside its edge where a box's would not, with no ring left on the can.
 */
export async function findRingsFollowTheOutlines(): Promise<void> {
  const state = await settledHarness();
  await openBar();
  await typeQuery("Can");
  // The can is off screen until Enter steps to it.
  await keyOnFocus("Enter");
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => foundOnOutlines(state, 32) === 1,
    () => `the can ringed along its curved rims, not ${foundSummary(state)}`,
  );
  await typeQuery("Rhombus");
  // With the whole board in view, the can the last search found has no ring left on it.
  state.fitBoard();
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => state.overlay()?.found?.length === 1,
    () => `only the rhombus ringed on the whole board, not ${foundSummary(state)}`,
  );
  await keyOnFocus("Enter");
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(
    () => state.overlay()?.found?.length === 1 && foundOnOutlines(state, 6) === 1,
    () => `the rhombus ringed along its outline, not ${foundSummary(state)}`,
  );
  await waitUntil(() => (state.overlay()?.findAlpha ?? 1) >= 1, "the ring drawn whole");
  await animationFrames(4);
  const width = SIZE["find-ring-width-current"];
  expectLineOnRing(
    state,
    "shape-rhombus",
    state.overlay()?.found?.[0]?.ring?.points,
    SIZE["find-ring-gap"] + width / 2,
    "find ring",
  );
  expectBoxSideClear(state, "shape-rhombus", SIZE["find-ring-gap"] + width);
}

/**
 * A person and an agent, each with a selection of outlines.
 */
const PEERS: readonly ScenePeer[] = [
  {
    session: "someone-else",
    name: "Ayo",
    kind: "person",
    cursor: null,
    selection: ["shape-circle", "shape-star", "shape-rectangle"],
  },
  {
    session: "agent-research",
    name: "Research agent",
    kind: "agent",
    cursor: null,
    selection: ["shape-star", "shape-rhombus"],
  },
];

/**
 * A person selects an oval, a star and a rectangle and an agent the star and a rhombus: each
 * outline that is not a box is followed along its edge, a step of `PEER_RING_GAP` out for each
 * of them on the star, the box's own side stays clear, and the rectangle keeps its box. No line
 * stays once both let go.
 */
export async function collaboratorsFollowTheOutlines(): Promise<void> {
  const state = await settledHarness();
  state.peers(PEERS);
  await waitUntil(
    () => (state.overlay()?.peerSelections?.length ?? 0) === 2,
    "both selections drawn",
  );
  await animationFrames(3);
  const [person, agent] = state.overlay()?.peerSelections ?? [];
  expectSameList(
    (person?.outlines ?? []).map((outline) => `${outline.ring}:${outline.edge !== undefined}`),
    ["1:true", "1:true", "1:false"],
    "the person's oval and star along their edges and the rectangle as its box",
  );
  expectSameList(
    (agent?.outlines ?? []).map((outline) => `${outline.ring}:${outline.edge !== undefined}`),
    ["2:true", "1:true"],
    "the agent's star a step further out and its rhombus along their edges",
  );
  // Each line drawn: its block, its place in that selection, and how many steps out it lies.
  const lines: readonly (readonly [string, number, number])[] = [
    ["shape-circle", 0, 1],
    ["shape-star", 1, 1],
    ["shape-star", 0, 2],
    ["shape-rhombus", 1, 1],
  ];
  const places: Point[] = [];
  for (const [id, block, step] of lines) {
    const outlines = (step === 2 || id === "shape-rhombus" ? agent : person)?.outlines;
    const edge = outlines?.[block]?.edge?.points;
    places.push(expectLineOnRing(state, id, edge, PEER_RING_GAP * step, "collaborator's line"));
    expectBoxSideClear(state, id, PEER_RING_GAP * step);
  }
  // Both let go: no line stays. Then both select again for the picture.
  state.peers(PEERS.map((peer) => ({ ...peer, selection: [] })));
  await waitUntil(
    () => (state.overlay()?.peerSelections?.length ?? 0) === 0,
    "no line left once both let go",
  );
  await animationFrames(2);
  for (const at of places) expectClearAt(state, at, "a line both let go of");
  state.peers(PEERS);
  await waitUntil(
    () => (state.overlay()?.peerSelections?.length ?? 0) === 2,
    "both selections drawn again",
  );
}

/**
 * The points of the line round the one selected block, or undefined when it is the box's.
 */
function selectedRing(state: HarnessState): readonly number[] | undefined {
  return state.overlay()?.outlines[0]?.ring?.points;
}

/**
 * The place `offset` pixels out of an oval's edge at its lower right, halfway between its right
 * and bottom points, for the oval filling `box`.
 */
function lowerRightOfOval(box: ReturnType<typeof boxOf>, offset: number): Point {
  const middle = middleOf(box);
  const [across, down] = [box.w / 2, box.h / 2];
  const length = Math.hypot(across, down);
  return {
    x: middle.x + across * Math.SQRT1_2 + (down / length) * offset,
    y: middle.y + down * Math.SQRT1_2 + (across / length) * offset,
  };
}

/**
 * Someone else makes the selected oval half as wide again: its line is redrawn along the oval at
 * the new width, with none left at the old one and no box round it.
 */
export async function selectionFollowsARemoteResize(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-circle";
  const { w, h } = expectDefined(state.block(id), "the oval");
  state.select([id]);
  await waitUntil(() => selectedRing(state) !== undefined, "the oval's line to follow it");
  await overlaySettled(state);
  await animationFrames(2);
  const offset = SIZE["selection-offset-outset"] - 0.5;
  const before = lowerRightOfOval(boxOf(state, id), offset);
  expectTrue(strongestNear(state, before) > SEEN, "the oval's line drawn at its old width");
  const wider = w * 1.5;
  const taken = state.remote([{ command: "board.block.resize", input: { id, w: wider, h } }]);
  expectTrue(taken, "the other person's resize taken");
  await waitUntil(() => {
    const across = (selectedRing(state) ?? []).filter((_, index) => index % 2 === 0);
    return Math.abs(Math.max(...across) - wider) < 1;
  }, "the oval's line to span its new width");
  await overlaySettled(state);
  await animationFrames(2);
  expectLineOnRing(state, id, selectedRing(state), offset, "selection line");
  expectClearAt(state, before, "the oval's line at its old width");
  expectNoBoxLine(state, id, SIZE["selection-offset-outset"]);
  expectHandlesOnTheBox(state, id);
}

/**
 * The selected rectangle becomes an oval and the change is undone: its line follows the oval,
 * then the rectangle's box again, with none left where the oval's was.
 */
export async function selectionFollowsAnUndoneOutline(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-rectangle";
  state.select([id]);
  await waitUntil(() => state.overlay()?.outlines.length === 1, "the rectangle's line");
  expectEqual(selectedRing(state), undefined, "the rectangle's line as its box");
  state.run("board.shape.switch", { ids: [id], shape: "circle" });
  await waitUntil(() => selectedRing(state) !== undefined, "the line to follow the oval");
  await overlaySettled(state);
  const offset = SIZE["selection-offset-outset"] - 0.5;
  const oval = expectLineOnRing(state, id, selectedRing(state), offset, "selection line");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(id)?.style?.shape === "rectangle", "the rectangle back");
  await waitUntil(
    () => state.overlay()?.outlines.length === 1 && selectedRing(state) === undefined,
    "the line to follow the rectangle again",
  );
  // An undo rings the block it restored while it flashes; the picture waits for that to clear.
  await waitUntil(() => (state.overlay()?.flashes?.length ?? 0) === 0, "the undo ring cleared");
  await overlaySettled(state);
  await animationFrames(2);
  for (const at of boxLinePlaces(state, id, SIZE["selection-offset-outset"])) {
    const alpha = strongestNear(state, at);
    expectTrue(alpha > SEEN, `the line drawn round the rectangle again, not alpha ${alpha}`);
  }
  expectClearAt(state, oval, "the oval's line");
}
