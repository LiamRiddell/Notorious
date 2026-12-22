/// <reference lib="dom" />
/**
 * @module
 * Rich text drawn by the scene rather than the kit's cards (#170, ADR-0121), played for the
 * coverage check (#1377): below the zoom where the cards take over, every block holding text is
 * drawn by the canvas in more than one color across its box (its ink over its fill or the
 * ground), so its runs (richLine.ts, textRuns.ts) are on screen and not a blank tile.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { expectCardsDrawnBy, settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";

/**
 * How many points a block's box is sampled at across and down.
 */
const SAMPLES = { across: 16, down: 8 };

/**
 * At the zoom the story opens at, the scene draws the cards, and each block holding text shows at
 * least two colors across its box: the text's runs and what they sit on.
 */
export async function richTextDrawnByTheScene(): Promise<void> {
  const state = await settledHarness();
  await expectCardsDrawnBy("scene");
  await animationFrames(4);
  const texted = state.blocks().filter((block) => block.text.trim().length > 0);
  expectTrue(texted.length > 0, "blocks holding text on the board");
  for (const block of texted) {
    const box = expectDefined(state.blockBounds(block.id), `${block.id} on screen`);
    const colors = new Set<string>();
    for (let across = 1; across < SAMPLES.across; across++) {
      for (let down = 1; down < SAMPLES.down; down++) {
        const point = {
          x: box.x + (box.w * across) / SAMPLES.across,
          y: box.y + (box.h * down) / SAMPLES.down,
        };
        colors.add(state.drawnColorAt(point).join());
      }
    }
    expectTrue(colors.size >= 2, `${block.id}'s text drawn by the scene (${colors.size} colors)`);
  }
}
