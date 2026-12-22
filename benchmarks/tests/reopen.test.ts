/**
 * @module
 * The reopen benchmark (#1225) reads the measuring run's line and holds it to
 * `app.reopen.first-frame`: within, over, not measured, a page that started again, and output
 * that is not a measurement at all.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { readBudgetsFile } from "../budgetCheck.ts";
import { MAX_OUTPUT, REOPEN_BUDGET, reopenMisses } from "../reopen.ts";

const BUDGETS = await readBudgetsFile();

/**
 * A measuring run's line with the reopen fields the test gives.
 */
function line(fields: Record<string, unknown>): string {
  return JSON.stringify({ shell: "deno-desktop", loadMs: 1_700, firstFrameMs: 1_740, ...fields });
}

Deno.test("reopen benchmark: a kept page within the budget passes, one over it misses", () => {
  assertEquals(reopenMisses(BUDGETS, line({ reopenFirstFrameMs: 11, reopenKeptPage: true })), []);
  const over = reopenMisses(BUDGETS, line({ reopenFirstFrameMs: 900, reopenKeptPage: true }));
  assertEquals(over.length, 1);
  assertStringIncludes(over[0] ?? "", `${REOPEN_BUDGET}: 900 ms`);
});

Deno.test("reopen benchmark: a page that started again misses however quick it was", () => {
  const misses = reopenMisses(BUDGETS, line({ reopenFirstFrameMs: 5, reopenKeptPage: false }));
  assertEquals(misses.length, 1);
  assertStringIncludes(misses[0] ?? "", "started again");
});

Deno.test("reopen benchmark: nothing measured is a miss, not a pass", () => {
  for (
    const fields of [{}, { reopenFirstFrameMs: null }, {
      reopenFirstFrameMs: null,
      reopenKeptPage: null,
    }]
  ) {
    const misses = reopenMisses(BUDGETS, line(fields));
    assertEquals(misses.length, 1, JSON.stringify(fields));
    assertStringIncludes(misses[0] ?? "", "not measured");
  }
});

Deno.test("reopen benchmark: the last measurement counts, and log lines around it are skipped", () => {
  const output = [
    "Runtime loaded successfully",
    line({ reopenFirstFrameMs: 900, reopenKeptPage: true }),
    "",
    line({ reopenFirstFrameMs: 12, reopenKeptPage: true }),
    "shutdown did not finish within 10000 ms",
  ].join("\r\n");
  assertEquals(reopenMisses(BUDGETS, output), []);
});

Deno.test("reopen benchmark: output that holds no measurement says so", () => {
  for (const output of ["", "not json", "[1,2]", "null", '{"reopenFirstFrameMs":"11"}']) {
    assertEquals(
      reopenMisses(BUDGETS, output),
      ["the measuring run printed no measurement"],
      output,
    );
  }
});

Deno.test("reopen benchmark: hostile fields and oversized output are read safely", () => {
  for (const word of PROTOTYPE_WORDS) {
    const hostile =
      `{"${word}": {"reopenFirstFrameMs": 1}, "reopenFirstFrameMs": 11, "reopenKeptPage": true}`;
    assertEquals(reopenMisses(BUDGETS, hostile), [], word);
  }
  for (const time of [-1, 1e12, "11", true]) {
    const misses = reopenMisses(BUDGETS, line({ reopenFirstFrameMs: time }));
    assertEquals(misses, ["the measuring run printed no measurement"], String(time));
  }
  const padded = `${"x".repeat(MAX_OUTPUT * 2)}\n${
    line({ reopenFirstFrameMs: 11, reopenKeptPage: true })
  }`;
  assertEquals(reopenMisses(BUDGETS, padded), []);
});
