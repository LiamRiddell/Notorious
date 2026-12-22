import { assert, assertEquals } from "@std/assert";
import { checkBudget, gridBoard, type LoadingResult, measureOrder, run } from "../loading.ts";
import { readBudgetsFile } from "../budgetCheck.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (orderP95Ms: number, firstStage = 100, previewP95Ms = 1): LoadingResult => ({
  blocks: 10_000,
  rounds: 30,
  orderP50Ms: 1,
  orderP95Ms,
  previewP50Ms: 1,
  previewP95Ms,
  firstStage,
});

Deno.test("bench loading: the ordering is held to its budget, and a whole-board first stage fails", () => {
  const file = budgetsFile([
    { id: "canvas.load.order.10k-blocks", limit: 16 },
    { id: "canvas.load.preview.read", limit: 30 },
  ]);
  assertEquals(checkBudget(file, result(16)), []);
  assertEquals(checkBudget(file, result(16.1)), [
    "canvas.load.order.10k-blocks: 16.1 ms against 16 ms",
  ]);
  assertEquals(checkBudget(file, result(Number.NaN)), ["no ordering was measured"]);
  assertEquals(checkBudget(file, result(1, 10_000)), [
    "canvas.load.order.10k-blocks: the first stage held the whole board",
  ]);
  assertEquals(checkBudget(file, result(1, 100, 30.1)), [
    "canvas.load.preview.read: 30.1 ms against 30 ms",
  ]);
  assertEquals(checkBudget(file, result(1, 100, Number.NaN)), ["no preview was read"]);
  assertEquals(checkBudget({}, result(1)).length, 2);
});

Deno.test("bench loading: the grid board nests every tenth block in a frame", () => {
  const board = gridBoard(25);
  assertEquals(board.length, 25);
  assertEquals(board[0]?.parent, null);
  assertEquals(board[3]?.parent, "b0");
  assertEquals(board[10]?.parent, null);
  assertEquals(board[13]?.parent, "b10");
});

Deno.test("bench loading: the view takes a small first stage and every block is kept", () => {
  const measured = measureOrder(3, 2_000);
  assertEquals(measured.times.length, 3);
  assert(measured.firstStage > 0 && measured.firstStage < 2_000);
});

Deno.test("bench loading: a small run orders and reads a preview", async () => {
  const measured = await run(3, 1_000);
  // Times are held to their budget by `deno task benchmark:loading`, not here: the test suite
  // runs files in parallel, so a time measured in it says more about the machine than the code.
  assert(Number.isFinite(measured.orderP95Ms));
  assert(Number.isFinite(measured.previewP95Ms));
});

Deno.test("bench loading: the real budgets file holds the budget this benchmark checks", async () => {
  assertEquals(checkBudget(await readBudgetsFile(), result(0.1)), []);
});
