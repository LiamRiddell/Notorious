import { assert, assertEquals } from "@std/assert";
import {
  checkBudget,
  checkKeystroke,
  type LayoutResult,
  measureKeystroke,
  randomTree,
  run,
} from "../layout.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (engine: LayoutResult["engine"], p95Ms: number, failed = 0): LayoutResult => ({
  engine,
  blocks: 10_000,
  rounds: 10,
  p50Ms: 1,
  p95Ms,
  failed,
});

Deno.test("bench layout: each engine is held to its budget, and a layout that drops blocks fails", () => {
  const file = budgetsFile([
    { id: "layout.tree.10k", limit: 50 },
    { id: "layout.mind-map.10k", limit: 50 },
  ]);
  assertEquals(checkBudget(file, [result("tree", 50), result("mindMap", 50)]), []);
  assertEquals(checkBudget(file, [result("tree", 50.1)]), [
    "layout.tree.10k: 50.1 ms against 50 ms",
  ]);
  assertEquals(checkBudget(file, [result("mindMap", Number.NaN)]), [
    "no mindMap layout was measured",
  ]);
  assertEquals(checkBudget(file, [result("tree", 1, 3)]), [
    "layout.tree.10k: 3 layouts did not place every block",
  ]);
  // An engine with no budget in the file is a miss, never a pass.
  assertEquals(checkBudget(file, [result("force", 1)]).length, 1);
});

Deno.test("bench layout: the board is the same every run, a random tree of every block", () => {
  const first = randomTree(500);
  assertEquals(randomTree(500), first);
  assertEquals(first.nodes.length, 500);
  assertEquals(first.edges.length, 499);
  // Each block but the first has one parent among the blocks before it.
  for (const [at, edge] of first.edges.entries()) {
    assertEquals(edge.to, `block-${at + 1}`);
    assert(Number(edge.from.slice("block-".length)) <= at, edge.from);
  }
  assertEquals(randomTree(0), { nodes: [], edges: [] });
});

Deno.test("bench layout: a small run lays every block out with each engine", () => {
  const results = run(1, 300);
  // The times are held to their budgets by `deno task benchmark:layout`, not here: the test
  // suite runs files in parallel, so a time measured in it says more about the machine.
  assertEquals(results.map((entry) => entry.engine), [
    "layers",
    "force",
    "tree",
    "mindMap",
    "radial",
    "circle",
    "grid",
    "pack",
  ]);
  for (const entry of results) {
    assert(Number.isFinite(entry.p95Ms), entry.engine);
    assertEquals(entry.failed, 0, entry.engine);
  }
});

Deno.test("bench layout: the real budgets file holds every budget this benchmark checks", async () => {
  const fast = [
    "layers",
    "force",
    "tree",
    "mindMap",
    "radial",
    "circle",
    "grid",
    "pack",
  ] as const;
  assertEquals(checkBudget(await readBudgetsFile(), fast.map((engine) => result(engine, 0.1))), []);
});

Deno.test("bench layout: a keystroke's layout is held to its budget, and one that drops blocks fails", () => {
  const file = budgetsFile([{ id: "layout.mind-map.keystroke-1k", limit: 4 }]);
  assertEquals(checkKeystroke(file, { p95Ms: 4, failed: 0 }), []);
  assertEquals(checkKeystroke(file, { p95Ms: 4.1, failed: 0 }), [
    "layout.mind-map.keystroke-1k: 4.1 ms against 4 ms",
  ]);
  assertEquals(checkKeystroke(file, { p95Ms: Number.NaN, failed: 0 }), [
    "no keystroke layout was measured",
  ]);
  assertEquals(checkKeystroke(file, { p95Ms: 1, failed: 2 }), [
    "layout.mind-map.keystroke-1k: 2 layouts did not place every block",
  ]);
  // A file with no such budget is a miss, never a pass.
  assertEquals(checkKeystroke(budgetsFile([]), { p95Ms: 1, failed: 0 }).length, 1);
});

Deno.test("bench layout: a small keystroke run lays every block out, and the real file holds its budget", async () => {
  const measured = measureKeystroke(1);
  assert(Number.isFinite(measured.p95Ms));
  assertEquals(measured.failed, 0);
  assertEquals(checkKeystroke(await readBudgetsFile(), { p95Ms: 0.1, failed: 0 }), []);
});
