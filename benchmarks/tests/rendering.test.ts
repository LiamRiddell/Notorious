import { assert, assertEquals } from "@std/assert";
import {
  checkBudget,
  measurePreview,
  measureRender,
  type RenderingResult,
  run,
} from "../rendering.ts";
import { budgetsFile } from "./budgetFile.ts";

const result = (p95Ms: number): RenderingResult => ({ rounds: 30, p50Ms: 1, p95Ms });

Deno.test("bench rendering: the core's share is held to its budget", () => {
  const file = budgetsFile([
    { id: "render.host.core-share", limit: 50 },
    { id: "render.preview.background.core-share", limit: 100 },
  ]);
  const full = (p95Ms: number, previewP95Ms: number): RenderingResult => ({
    ...result(p95Ms),
    previewP95Ms,
  });
  assertEquals(checkBudget(file, full(50, 100)), []);
  assertEquals(checkBudget(file, full(50.1, 100)), [
    "render.host.core-share: 50.1 ms against 50 ms",
  ]);
  assertEquals(checkBudget(file, full(1, 100.1)), [
    "render.preview.background.core-share: 100.1 ms against 100 ms",
  ]);
  assertEquals(checkBudget(file, full(Number.NaN, 1)), ["no render was measured"]);
  assertEquals(checkBudget(file, result(1)), ["no background preview was measured"]);
  assertEquals(checkBudget({}, full(1, 1)).length, 2);
});

Deno.test("bench rendering: every background preview is kept and announced for a new board", async () => {
  const times = await measurePreview(3);
  assertEquals(times.length, 3);
  assert(times.every((time) => time > 0 && time < 10_000));
});

Deno.test("bench rendering: every round paints through a new window and answers", async () => {
  const times = await measureRender(3);
  assertEquals(times.length, 3);
  assert(times.every((time) => time > 0 && time < 5_000));
});

Deno.test("bench rendering: a run reports its rounds and percentiles", async () => {
  const measured = await run(4);
  assertEquals(measured.rounds, 4);
  assert(measured.p50Ms <= measured.p95Ms);
});
