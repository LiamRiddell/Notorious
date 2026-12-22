import { assert, assertEquals } from "@std/assert";
import { MIRROR_LIMIT } from "../../packages/app/src/boardMirror.ts";
import { boardOf, checkBudget, measureBuild } from "../boardMirror.ts";
import { readBudgetsFile } from "../budgetCheck.ts";

Deno.test("board mirror benchmark: a small board is mirrored in a window of at most the limit", () => {
  const blocks = boardOf(300);
  assertEquals(blocks.length, 300);
  const { times, mirror } = measureBuild(5, blocks);
  assertEquals(times.length, 5);
  assert(mirror.entries.length > 0 && mirror.entries.length <= MIRROR_LIMIT);
  assert(times.every((time) => Number.isFinite(time) && time >= 0));
});

Deno.test("board mirror benchmark: an empty board builds an empty mirror, never a crash", () => {
  const { mirror } = measureBuild(2, []);
  assertEquals(mirror.entries.length, 0);
  assertEquals(mirror.active, null);
});

Deno.test("board mirror benchmark: the real budgets file holds its row, and a reading past it is named", async () => {
  const file = await readBudgetsFile();
  const result = { blocks: 10_000, entries: 50, rounds: 1 };
  assertEquals(checkBudget(file, { ...result, buildP50Ms: 1, buildP95Ms: 1.9 }), []);
  assertEquals(
    checkBudget(file, { ...result, buildP50Ms: 1, buildP95Ms: 2.1 }),
    ["app.board-mirror.build: 2.1 ms against 2 ms"],
  );
  assertEquals(
    checkBudget(file, { ...result, buildP50Ms: 1, buildP95Ms: Number.NaN }),
    ["no mirror was built"],
  );
});
