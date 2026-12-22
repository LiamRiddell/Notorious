import { fromFileUrl } from "@std/path";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { type Budget, loadBudgets, meetsBudget, parseBudgets } from "../budgets.ts";

const GOOD: Budget = {
  id: "canvas.keystroke",
  description: "Keystroke",
  unit: "ms",
  limit: 16,
  kind: "max",
  source: "docs/architecture/canvas.md",
};

Deno.test("parseBudgets accepts a well-formed file", () => {
  const { budgets, problems } = parseBudgets({ version: 1, budgets: [GOOD] });
  assertEquals(problems, []);
  assertEquals(budgets.length, 1);
});

Deno.test("parseBudgets names every problem in a bad entry", () => {
  const bad = {
    id: "Bad Id",
    description: "",
    unit: "s",
    limit: -1,
    kind: "avg",
    source: "../etc/passwd",
    extra: 1,
  };
  const { budgets, problems } = parseBudgets({ version: 2, budgets: [bad, GOOD, GOOD] });
  // Only the first copy of the good entry survives: the second reuses its id.
  assertEquals(budgets.length, 1);
  for (
    const expected of [
      "version must be 1",
      "unknown fields: extra",
      "id must be",
      "description",
      "unit must be",
      "limit must be",
      "kind must be",
      "source must be",
      "used twice",
    ]
  ) {
    assert(
      problems.some((problem) => problem.includes(expected)),
      `${expected} not in ${problems.join(" | ")}`,
    );
  }
});

Deno.test("parseBudgets refuses every non-finite or non-positive limit", () => {
  for (const limit of NUMERIC_EDGES.filter((edge) => !(Number.isFinite(edge) && edge > 0))) {
    assert(
      parseBudgets({ version: 1, budgets: [{ ...GOOD, limit }] }).problems.length > 0,
      String(limit),
    );
  }
});

Deno.test("parseBudgets survives values of every shape and prototype-word ids", () => {
  for (const value of VALUE_EDGES) parseBudgets(value);
  for (const value of VALUE_EDGES) parseBudgets({ version: 1, budgets: [value] });
  for (const word of PROTOTYPE_WORDS) {
    assert(
      parseBudgets({ version: 1, budgets: [{ ...GOOD, id: word }] }).problems.length > 0,
      word,
    );
  }
});

Deno.test("meetsBudget reads max and min the right way round, at the boundary too", () => {
  const max = GOOD;
  const min: Budget = { ...GOOD, kind: "min", limit: 60 };
  assert(meetsBudget(max, 16));
  assert(!meetsBudget(max, 16.0001));
  assert(meetsBudget(min, 60));
  assert(!meetsBudget(min, 59.9));
  assert(!meetsBudget(max, Number.NaN));
  assert(!meetsBudget(min, Number.POSITIVE_INFINITY));
});

Deno.test("the repository's budgets file is well formed and every source page exists", async () => {
  const { budgets, problems } = await loadBudgets(fromFileUrl(new URL("../..", import.meta.url)));
  assertEquals(problems, []);
  assert(budgets.length >= 10);
});

Deno.test("parseBudgets reads each field through its schema, naming each failure", () => {
  const blank = parseBudgets({ version: 1, budgets: [{ ...GOOD, description: "   " }] });
  assertEquals(blank.problems, ["canvas.keystroke: description must be text"]);
  const missing = parseBudgets({ version: 1, budgets: [{ id: "canvas.keystroke" }] });
  assertEquals(missing.problems.length, 5);
  assertEquals(parseBudgets([]).problems, ["the file must hold an object"]);
  assertEquals(parseBudgets({ version: 1, budgets: {} }).problems, ["budgets must be a list"]);
  assertEquals(parseBudgets({ version: 1, budgets: [7] }).problems, ["budget 1 must be an object"]);
});

Deno.test("parseBudgets: hostile: prototype names as fields are unknown fields, not reads", () => {
  for (const word of ["__proto__", "constructor", "prototype"]) {
    const entry = JSON.parse(`{${JSON.stringify(word)}: 1}`);
    const { problems } = parseBudgets({ version: 1, budgets: [entry] });
    assert(problems.length > 0, word);
  }
  const { problems } = parseBudgets({ version: 1, budgets: [{ ...GOOD, toString: 1 }] });
  assertEquals(problems, ["budget 1 has unknown fields: toString"]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});
