/// <reference lib="dom" />
/**
 * @module
 * A stroke keeps its color across the 35% swap (#3026, `docs/product/blocks/drawing.md`): below it
 * the board draws the stroke in pixels, from it up the kit's card draws it as SVG, and a pen line
 * of each palette color reads the same either side, within a few steps a channel. The play shows
 * the board at 34%, reads the pixel in the middle of each line, shows it at 36%, reads the fill the
 * card draws and compares the two.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { STROKE_INK_COLORS } from "./strokeFixtures.ts";

/**
 * The most a channel of the two reads may differ, in steps of 255: the colors are the same token
 * drawn two ways, so only rounding is allowed for.
 */
const TOLERANCE = 6;

/**
 * Shows the board at `zoom` with the middle of the lines in the middle of the canvas.
 */
async function showAt(state: HarnessState, zoom: number): Promise<void> {
  const blocks = state.blocks().filter((block) => block.id.startsWith("stroke-ink-"));
  const middleX = blocks.reduce((sum, block) => sum + block.x + block.w / 2, 0) / blocks.length;
  const middleY = blocks.reduce((sum, block) => sum + block.y + block.h / 2, 0) / blocks.length;
  state.setCamera({
    x: middleX - state.canvas.clientWidth / 2 / zoom,
    y: middleY - state.canvas.clientHeight / 2 / zoom,
    zoom,
  });
  await animationFrames(8);
}

/**
 * The red, green and blue of a CSS color the page computed (`rgb(r, g, b)` or `rgba(...)`).
 */
function channelsOf(css: string): readonly [number, number, number] {
  const numbers = (css.match(/[\d.]+/g) ?? []).map(Number);
  return [numbers[0] ?? Number.NaN, numbers[1] ?? Number.NaN, numbers[2] ?? Number.NaN];
}

/**
 * Each palette colored pen line reads the same color at 34%, where the board draws it, and at 36%,
 * where its card does.
 */
export async function strokeKeepsItsColorAcrossTheSwap(): Promise<void> {
  const state = await settledHarness();
  // Below the swap the board's pixels draw each line: read the middle of each.
  await showAt(state, 0.34);
  const below = new Map<string, readonly [number, number, number]>();
  for (const color of STROKE_INK_COLORS) {
    const id = `stroke-ink-${color}`;
    const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
    const [red, green, blue, alpha] = state.drawnColorAt(middle);
    expectTrue(alpha === 255, `${id} is drawn solid by the board at 34%, alpha ${alpha}`);
    below.set(id, [red, green, blue]);
  }
  // From the swap up each line's card draws it as SVG: read the fill it computed and compare.
  await showAt(state, 0.36);
  for (const color of STROKE_INK_COLORS) {
    const id = `stroke-ink-${color}`;
    const selector = `[data-block="${CSS.escape(id)}"] [data-stroke-card] path`;
    await waitUntil(() => document.querySelector(selector) !== null, `the card of ${id}`);
    const path = expectDefined(document.querySelector(selector) ?? undefined, `the card of ${id}`);
    const above = channelsOf(getComputedStyle(path).fill);
    const drawn = expectDefined(below.get(id), `${id} read at 34%`);
    for (const [index, name] of ["red", "green", "blue"].entries()) {
      const gap = Math.abs((drawn[index] ?? Number.NaN) - (above[index] ?? Number.NaN));
      expectTrue(
        gap <= TOLERANCE,
        `${id}'s ${name} reads ${drawn[index]} at 34% and ${above[index]} at 36%`,
      );
    }
  }
}
