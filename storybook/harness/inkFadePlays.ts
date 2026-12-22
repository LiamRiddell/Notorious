/// <reference lib="dom" />
/**
 * @module
 * Play steps for the pen's line when smart drawing turns it into a shape (#1827, design
 * specification 4.23.17): the line the pen lifted stays on the board and fades out over
 * `duration-swap` while its shape enters, so the one becomes the other; under reduced motion it
 * goes at once; a line the board does not recognize goes at once as its drawing arrives. Each play
 * reads the line's opacity frame by frame from the scene (`inkAlpha`).
 */
import type { Point } from "@notorious/canvas";
import { STROKE } from "@notorious/plugin-drawings/model";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragAlongCanvas } from "./gestures.ts";
import { drawRoughRectangle, turnSmartDrawingOn } from "./smartDrawingPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * How many frames a play watches the line for before it fails: far more than `duration-swap`.
 */
const WATCH_FRAMES = 90;

/**
 * What a play saw while it drew: the line's opacity at each frame from the pen's first press, with
 * null while the scene holds none, and what the drawing answered.
 */
interface Watched<Drawn> {
  readonly seen: (number | null)[];
  readonly drawn: Drawn;
}

/**
 * Runs `draw` and reads the line's opacity every frame from its start until the scene holds none
 * again after holding one, so a line held for only a few frames is not missed.
 */
async function watched<Drawn>(
  state: HarnessState,
  draw: () => Promise<Drawn>,
): Promise<Watched<Drawn>> {
  const seen: (number | null)[] = [];
  let finished = false;
  const drawing = draw().finally(() => {
    finished = true;
  });
  for (let frame = 0; frame < WATCH_FRAMES; frame++) {
    seen.push(state.inkAlpha());
    if (finished && seen.at(-1) === null && seen.some((value) => value !== null)) break;
    await animationFrames(1);
  }
  return { seen, drawn: await drawing };
}

/**
 * The opacities that are numbers, in order.
 */
function shown(seen: readonly (number | null)[]): number[] {
  return seen.flatMap((value) => value === null ? [] : [value]);
}

/**
 * A wave across the empty board that the board does not take for a shape.
 */
function wave(from: Point): Point[] {
  return Array.from({ length: 40 }, (_, step) => ({
    x: from.x + step * 6,
    y: from.y + Math.sin(step / 3) * 30,
  }));
}

/**
 * With Smart drawing on, a rough rectangle's line stays when the pen lifts, fades out through
 * opacities between whole and gone, never brightens, and is gone by the time its shape has entered.
 */
export async function recognizedLineFadesIntoItsShape(): Promise<void> {
  await turnSmartDrawingOn(false);
  const state = await settledHarness();
  const { seen, drawn: before } = await watched(state, drawRoughRectangle);
  const alphas = shown(seen);
  expectTrue(alphas.length > 1, `the line to be held and fade, not ${JSON.stringify(seen)}`);
  expectEqual(alphas[0], 1, "the line to be whole when the pen lifts");
  expectTrue(
    alphas.some((alpha) => alpha > 0.02 && alpha < 0.98),
    `the line to pass through opacities between whole and gone, not ${JSON.stringify(alphas)}`,
  );
  expectTrue(
    alphas.every((alpha, at) => at === 0 || alpha <= (alphas[at - 1] ?? 1) + 1e-9),
    `the line never to brighten, not ${JSON.stringify(alphas)}`,
  );
  await waitUntil(() => state.blocks().length === before.size + 1, "the shape");
  expectEqual(state.inkAlpha(), null, "no line left once the shape has entered");
}

/**
 * Under reduced motion the recognized line goes at once: it is never seen at an opacity between
 * whole and gone.
 */
export async function recognizedLineGoesAtOnceUnderReducedMotion(): Promise<void> {
  await turnSmartDrawingOn(false);
  const state = await settledHarness();
  await withReducedMotion(async () => {
    const { seen, drawn: before } = await watched(state, drawRoughRectangle);
    expectTrue(
      shown(seen).every((alpha) => alpha === 1),
      `the line to be whole or gone, never between, not ${JSON.stringify(seen)}`,
    );
    await waitUntil(() => state.blocks().length === before.size + 1, "the shape");
    expectEqual(state.inkAlpha(), null, "no line left");
  });
}

/**
 * A line the board does not take for a shape goes at once as its drawing arrives: it is never seen
 * at an opacity between whole and gone, and the board gets a drawing and no shape.
 */
export async function otherLineGoesAtOnce(): Promise<void> {
  await turnSmartDrawingOn(false);
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  const { seen } = await watched(state, () => dragAlongCanvas(state.canvas, wave(from)));
  expectTrue(
    shown(seen).every((alpha) => alpha === 1),
    `the line to be whole or gone, never between, not ${JSON.stringify(seen)}`,
  );
  await waitUntil(
    () => state.blocks().some((block) => !before.has(block.id) && block.kind === STROKE.kind),
    "the drawing",
  );
}
