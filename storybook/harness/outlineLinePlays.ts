/// <reference lib="dom" />
/**
 * @module
 * Play steps for the lines round a block that follow its true edge (#1825): the hover line and
 * the selection line round the nine basic outlines that are not boxes and round a stroke, read
 * from the overlay's own pixels. The overlay hands the line its outline (`ring`); each play picks
 * a place on that outline away from the dots and handles at the box's corners and middles, works
 * out where the line must be there (on the edge, half its width inside it, for a hover line;
 * `selection-offset-outset` outside it for a selection line, and outside a thin stroke's ink for
 * both) and reads the overlay's pixels round it. A line drawn along the box instead would miss
 * that place, and a box's own line would show where the outline's does not.
 */
import { SIZE } from "@notorious/ui";
import type { Point } from "@notorious/canvas";
import type { HarnessState } from "./harnessState.ts";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas } from "./gestures.ts";
import { overlayPixel, overlaySettled } from "./selectionPlays.ts";

/**
 * How opaque a pixel of a one pixel line that falls between two rows still is: the half it gets
 * from each, with room for the antialiasing of a slanted edge.
 */
const SEEN = 60;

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
 * inward) at a place on it clear of the dots and handles, and none at the box's own line there.
 */
function expectLineOnRing(
  state: HarnessState,
  id: string,
  ring: readonly number[] | undefined,
  offset: number,
  what: string,
): void {
  expectTrue(
    ring !== undefined && ring.length >= 6,
    `${id}'s ${what} to carry its outline, not ${ring?.length ?? 0} numbers`,
  );
  const box = boxOf(state, id);
  const { at, out } = placeOnRing(ring ?? [], box, state.camera().zoom);
  const line = { x: at.x + out.x * offset, y: at.y + out.y * offset };
  const alpha = strongestNear(state, line);
  expectTrue(
    alpha > SEEN,
    `${id}'s ${what} to lie ${offset} pixels out of its outline at ${line.x.toFixed(1)}, ${
      line.y.toFixed(1)
    }, not alpha ${alpha}`,
  );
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
 * Selects each outline alone and checks the line follows it: the overlay's selection carries the
 * outline, the line is `selection-offset-outset` outside the edge there, and the box's own line
 * is not drawn.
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
