import { assert, assertEquals } from "@std/assert";
import { errorPercent, worstError } from "../boardCost.ts";

const MB = 1024 * 1024;

Deno.test("board cost: the error is the share the count is off by, in percent, never negative", () => {
  assertEquals(errorPercent({ stateBytes: 1, measuredBytes: 100 * MB, countedBytes: 80 * MB }), 20);
  assertEquals(
    errorPercent({ stateBytes: 1, measuredBytes: 100 * MB, countedBytes: 120 * MB }),
    20,
  );
  assertEquals(errorPercent({ stateBytes: 1, measuredBytes: 100 * MB, countedBytes: 100 * MB }), 0);
});

Deno.test("board cost: a reading of nothing is no measurement, never a zero error", () => {
  assert(Number.isNaN(errorPercent({ stateBytes: 1, measuredBytes: 0, countedBytes: 5 * MB })));
  assert(Number.isNaN(errorPercent({ stateBytes: 1, measuredBytes: -5, countedBytes: 5 * MB })));
  assert(Number.isNaN(errorPercent({ stateBytes: 1, measuredBytes: Number.NaN, countedBytes: 0 })));
});

Deno.test("board cost: the worst error of the boards counts, and one with nothing measured fails the run", () => {
  const good = { stateBytes: 1, measuredBytes: 100 * MB, countedBytes: 90 * MB };
  const bad = { stateBytes: 1, measuredBytes: 100 * MB, countedBytes: 40 * MB };
  assertEquals(worstError([good, bad, good]), 60);
  assert(Number.isNaN(worstError([])));
  assert(Number.isNaN(worstError([good, { ...good, measuredBytes: 0 }])));
});
