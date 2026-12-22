/**
 * @module
 * The board recovery measurement on the real workers (#1445): a page follows a loaded
 * 1,000-block board, its board worker fails with notes told done and notes on their way, and the
 * measurement answers a time only once the page's view holds every note told done and the board
 * has taken a new write. No time is held to a limit here: the tests share the machine with every
 * other test file, and the budget is held by `deno task benchmark:core`, which runs alone.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import {
  BOARD_BLOCKS,
  MAX_BOARD_BLOCKS,
  MAX_RECOVERIES,
  measureRecoveries,
  RECOVERIES,
} from "../boardRecovery.ts";

Deno.test("board recovery benchmark: a 1,000-block board recovers with every note told done, measured as a time", async () => {
  const samples = await measureRecoveries(1);
  assertEquals(samples.length, 1);
  const [took] = samples;
  assert(took !== undefined && Number.isFinite(took) && took > 0, `measured ${took}`);
});

Deno.test("board recovery benchmark: an empty board recovers too, and no recoveries asked for measures none", async () => {
  assertEquals((await measureRecoveries(1, 0)).length, 1);
  assertEquals(await measureRecoveries(0), []);
  assertEquals([RECOVERIES, BOARD_BLOCKS], [5, 1_000]);
});

Deno.test("board recovery benchmark: a count or a board size that is not a whole number in range is refused", async () => {
  for (const times of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_RECOVERIES + 1, 1e9]) {
    await assertRejects(() => measureRecoveries(times), ArgumentOutOfRangeError, "whole number");
  }
  for (const blocks of [-1, 0.5, Number.NaN, MAX_BOARD_BLOCKS + 1]) {
    await assertRejects(() => measureRecoveries(1, blocks), ArgumentOutOfRangeError, "blocks");
  }
});
