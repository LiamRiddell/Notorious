/**
 * @module
 * The one chip height (`blockChip.ts`, #1741, K12): the tag chip, the status chip, the reaction
 * pill and the fold badge all draw at the kit's `block-chip-height`, and none is under 12 pixels.
 */
import { assert, assertEquals } from "@std/assert";
import { BLOCK_CHIP_HEIGHT, LEAST_CHIP_HEIGHT } from "../src/blockChip.ts";
import { FOLD_BADGE_HEIGHT } from "../src/foldBadges.ts";
import { REACTION_PILL_HEIGHT } from "../src/reactionPills.ts";
import { STATUS_CHIP_HEIGHT } from "../src/statusChips.ts";
import { CHIP_HEIGHT } from "../src/tagChips.ts";

Deno.test("chip height: every chip on a block draws at the one height, which no chip is under 12 below", () => {
  for (
    const height of [CHIP_HEIGHT, STATUS_CHIP_HEIGHT, REACTION_PILL_HEIGHT, FOLD_BADGE_HEIGHT]
  ) {
    assertEquals(height, BLOCK_CHIP_HEIGHT);
    assert(height >= LEAST_CHIP_HEIGHT);
  }
});

Deno.test("chip height: it is the kit's block-chip-height token, 20", async () => {
  const css = await Deno.readTextFile(
    new URL("../../ui/tokens/tokens.css", import.meta.url),
  );
  const match = /--block-chip-height:\s*(\d+)px/.exec(css);
  assertEquals(Number(match?.[1]), BLOCK_CHIP_HEIGHT);
});
