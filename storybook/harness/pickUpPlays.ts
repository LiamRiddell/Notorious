/// <reference lib="dom" />
/**
 * @module
 * A sticky picked up and put down (#1820, sticky.md section 11): held by a drag it is drawn
 * `scale-pickup` larger, and let go it settles back to its own size; with less motion it keeps its
 * size throughout. Read on the kit's card, whose transform the card layer writes.
 */
import { SCALE } from "@notorious/ui/motion";
import { expectDefined, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, dragOnCanvas } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The sticky the plays hold.
 */
const STICKY_ID = "sticky-two";

/**
 * How much larger the card of `id` is drawn than its own size, from its computed transform (a 2D
 * matrix whose first number is the scale along the row), or 1 when it has none.
 */
function scaleOf(id: string): number {
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  const transform = card === null ? "none" : getComputedStyle(card).transform;
  const numbers = /^matrix\(([^)]*)\)$/.exec(transform)?.[1]?.split(",").map(Number);
  return numbers?.[0] ?? 1;
}

/**
 * Drags the sticky a short way, reading its scale in the middle of the drag and, once it is let
 * go, after it has settled. Answers what it read.
 */
async function dragTheSticky(): Promise<{ readonly held: number; readonly settled: number }> {
  const state = await settledHarness();
  // Held a short way along a path of steps, read in the middle of the drag after the rise has run.
  const from = expectDefined(state.blockOnScreen(STICKY_ID), "the sticky on screen");
  let held = 1;
  await dragOnCanvas(state.canvas, from, { x: from.x + 120, y: from.y + 60 }, {
    steps: 16,
    ctrlKey: true,
    onStep: async (step) => {
      if (step === 13) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        held = scaleOf(STICKY_ID);
      }
    },
  });
  await animationFrames(2);
  const seen: number[] = [];
  const started = performance.now();
  while (Math.abs(scaleOf(STICKY_ID) - 1) >= 0.0005) {
    seen.push(Math.round(scaleOf(STICKY_ID) * 10_000) / 10_000);
    if (performance.now() - started > 3_000) {
      throw new StoryCheckError(
        `the sticky never settled to its size: ${seen.slice(-3).join(" ")}`,
      );
    }
    await animationFrames(6);
  }
  return { held, settled: scaleOf(STICKY_ID) };
}

/**
 * Held by a drag the sticky is drawn `scale-pickup` larger, and once let go it is its own size.
 */
export async function stickyRisesWhileHeld(): Promise<void> {
  const { held, settled } = await dragTheSticky();
  expectNear(held, SCALE["scale-pickup"], 0.002, "the card's scale while it is held");
  expectNear(settled, 1, 0.0005, "the card's scale once it is let go and has settled");
}

/**
 * With less motion asked for, the sticky is never drawn larger.
 */
export async function reducedMotionKeepsItsSize(): Promise<void> {
  await withReducedMotion(async () => {
    const { held, settled } = await dragTheSticky();
    expectTrue(held === 1, `the card keeps its size while held (${held})`);
    expectTrue(settled === 1, "and when let go");
  });
}
