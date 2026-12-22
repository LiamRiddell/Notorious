/// <reference lib="dom" />
/**
 * @module
 * Blocks gliding to a new place (#510, ADR-0138), on the sticky colors board: sticky a, selected,
 * is moved 400 units right by someone else, and its outline is drawn part of the way there on
 * the frames between, then where the board has it; a move of 10, an arrow key's nudge, jumps,
 * drawn there on the next frame with nothing in between.
 */
import { expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The sticky moved.
 */
const ID = "sticky-a";

/**
 * Where the selection's outline is drawn now, left edge, in board units; NaN with none drawn.
 */
function outlineLeft(state: HarnessState): number {
  return state.overlay()?.outlines[0]?.x ?? Number.NaN;
}

/**
 * Moves sticky a to `x` as someone else on the board, and answers each left edge its outline is
 * drawn at, frame by frame, until it is drawn there or 30 frames pass.
 */
async function moveAndWatch(
  state: HarnessState,
  x: number,
  y: number,
): Promise<number[]> {
  // The outline sits a set distance from the block's own left edge, whatever the move.
  const offset = outlineLeft(state) - (state.block(ID)?.x ?? Number.NaN);
  const ran = state.remote([{
    command: "board.block.move",
    input: { id: ID, x, y },
  }]);
  expectTrue(ran, "the move ran");
  const seen: number[] = [];
  for (let frame = 0; frame < 30; frame++) {
    await animationFrames(1);
    const left = outlineLeft(state) - offset;
    seen.push(left);
    if (Math.abs(left - x) < 0.5) break;
  }
  return seen;
}

/**
 * Whether a move of sticky a to `x` is seen drawn part of the way there, landing at `x`: tried
 * up to three times, back and forth, since a page too busy to draw a frame within the glide
 * draws only its end.
 */
async function seenGliding(
  state: HarnessState,
  from: number,
  x: number,
  y: number,
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const target = attempt % 2 === 0 ? x : from;
    const start = attempt % 2 === 0 ? from : x;
    const seen = await moveAndWatch(state, target, y);
    expectTrue(
      Math.abs((seen.at(-1) ?? 0) - target) < 0.5,
      `a drawn where it landed (${seen})`,
    );
    const between = (left: number) =>
      left > Math.min(start, target) + 1 &&
      left < Math.max(start, target) - 1;
    if (seen.some(between)) return target;
  }
  throw new StoryCheckError("a was never drawn on its way in three moves");
}

/**
 * A long move glides through the places between; a nudge jumps.
 */
export async function glideIntoPlace(): Promise<void> {
  const state = await settledHarness();
  const start = state.block(ID);
  expectTrue(start !== undefined, "sticky a");
  // The view on a and the room to its right, so its outline is drawn the whole way.
  state.setCamera({ x: start.x - 100, y: start.y - 100, zoom: 0.5 });
  state.select([ID]);
  await waitUntil(() => state.overlay()?.outlines.length === 1, "a outlined");
  // A long move: the board has it at once, and the outline passes the places between.
  const landed = await seenGliding(state, start.x, start.x + 400, start.y);
  expectTrue(state.block(ID)?.x === landed, "the board has a where it landed");
  // A nudge of 10: drawn there on the next frame it is drawn moved, nothing in between.
  const jumped = await moveAndWatch(state, landed + 10, start.y);
  expectTrue(
    jumped.every((left) => Math.abs(left - landed) < 0.5 || Math.abs(left - landed - 10) < 0.5),
    `a nudge jumps (${jumped.join(", ")})`,
  );
}
