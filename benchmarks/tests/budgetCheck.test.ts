import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { enforcedFailure, isTimingMiss, missedBudgets, reportMisses } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const FILE = budgetsFile([
  { id: "area.time", limit: 10 },
  { id: "area.rate", limit: 60, kind: "min", unit: "fps" },
]);

Deno.test("missedBudgets: a maximum is met at its limit, a minimum at or above it", () => {
  assertEquals(
    missedBudgets(FILE, [{ id: "area.time", value: 10 }, { id: "area.rate", value: 60 }]),
    [],
  );
  assertEquals(
    missedBudgets(FILE, [{ id: "area.time", value: 10.1 }, { id: "area.rate", value: 59.9 }]),
    [
      "area.time: 10.1 ms against 10 ms",
      "area.rate: 59.9 fps against 60 fps",
    ],
  );
  assertEquals(missedBudgets(FILE, []), []);
});

Deno.test("missedBudgets: edge: a value that is not finite is nothing measured, in its own words", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(missedBudgets(FILE, [{ id: "area.time", value }]), [
      "area.time: nothing was measured",
    ]);
    assertEquals(missedBudgets(FILE, [{ id: "area.time", value, unmeasured: "no seek" }]), [
      "no seek",
    ]);
  }
  for (const value of NUMERIC_EDGES.filter(Number.isFinite)) {
    assertEquals(missedBudgets(FILE, [{ id: "area.time", value }]).length, value <= 10 ? 0 : 1);
  }
});

Deno.test("missedBudgets: hostile: a file or entry not held whole is no budget", async () => {
  const files: unknown[] = [
    ...VALUE_EDGES,
    { budgets: [{ id: "area.time", limit: 10 }] },
    { version: 1, budgets: [{ ...budgetEntry(), limit: -1 }] },
    { version: 1, budgets: [{ ...budgetEntry(), extra: true }] },
    { version: 1, budgets: "area.time" },
    Object.create({ version: 1, budgets: [budgetEntry()] }),
  ];
  await expectPrototypeUntouched(() => {
    for (const file of files) {
      assertEquals(missedBudgets(file, [{ id: "area.time", value: 1 }]), [
        "area.time has no budget",
      ]);
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(missedBudgets(FILE, [{ id: word, value: 1 }]), [`${word} has no budget`]);
    }
  });
});

Deno.test("missedBudgets: an id used twice keeps the first budget", () => {
  const file = budgetsFile([{ id: "area.time", limit: 10 }, { id: "area.time", limit: 1 }]);
  assertEquals(missedBudgets(file, [{ id: "area.time", value: 5 }]), []);
});

/**
 * One whole budget entry for `area.time`, as the file holds it.
 */
function budgetEntry(): Record<string, unknown> {
  return {
    id: "area.time",
    description: "A budget a test sets",
    unit: "ms",
    kind: "max",
    limit: 10,
    source: "docs/architecture/canvas.md",
  };
}

Deno.test("isTimingMiss: only a reading in milliseconds or frames per second is a timing miss", () => {
  assertEquals(isTimingMiss("core.keystroke.20-agents: 22.6 ms against 16 ms"), true);
  assertEquals(isTimingMiss("with sync: area.rate: 59.9 fps against 60 fps"), true);
  assertEquals(isTimingMiss("core.memory.50-boards: 1600 MB against 1500 MB"), false);
  assertEquals(isTimingMiss("core.board-cost.error: 9 percent against 5 percent"), false);
  assertEquals(isTimingMiss("area.time: nothing was measured"), false);
  assertEquals(isTimingMiss("area.time has no budget"), false);
  assertEquals(isTimingMiss("sync: no pass ended while the measures ran"), false);
  assertEquals(isTimingMiss(""), false);
  for (const word of PROTOTYPE_WORDS) assertEquals(isTimingMiss(word), false);
});

Deno.test("reportMisses: a developer machine fails on any miss, a hosted runner only on one that is not timing", () => {
  const before = Deno.exitCode;
  try {
    const timing = "area.time: 12 ms against 10 ms";
    Deno.exitCode = 0;
    reportMisses([], false);
    assertEquals(Deno.exitCode, 0);
    reportMisses([timing], false);
    assertEquals(Deno.exitCode, 1);
    Deno.exitCode = 0;
    reportMisses([timing], true);
    assertEquals(Deno.exitCode, 0);
    for (const hard of ["area.time: nothing was measured", "area.time has no budget"]) {
      Deno.exitCode = 0;
      reportMisses([timing, hard], true);
      assertEquals(Deno.exitCode, 1, hard);
    }
    Deno.exitCode = 0;
    reportMisses(["area.memory: 2000 MB against 1500 MB"], true);
    assertEquals(Deno.exitCode, 1);
  } finally {
    Deno.exitCode = before;
  }
});

Deno.test("enforcedFailure: only a run asked to enforce fails, and a hosted runner forgives timing", () => {
  const timing = ["area.time: 12 ms against 10 ms"];
  assertEquals(enforcedFailure(timing, [], false), false);
  assertEquals(enforcedFailure(timing, ["--enforce"], false), true);
  assertEquals(enforcedFailure(timing, ["--enforce"], true), false);
  assertEquals(
    enforcedFailure([...timing, "area.time: nothing was measured"], ["--enforce"], true),
    true,
  );
  assertEquals(enforcedFailure([], ["--enforce"], true), false);
});
