import { NO_DESCRIBE_SPLIT } from "../describeSplit.ts";
import { assert, assertEquals } from "@std/assert";
import { readBudgetsFile } from "../budgetCheck.ts";
import { addCall, checkBudgets, newWord, run, type SearchWorkerResult } from "../searchWorker.ts";
import { budgetsFile } from "./budgetFile.ts";

const WITHIN: SearchWorkerResult = {
  blocks: 100_000,
  boards: 100,
  cores: 8,
  idleKeystrokeP95Ms: 5,
  idleKeystrokeMaxMs: 8,
  readingKeystrokes: 700,
  readingKeystrokeP95Ms: 18,
  readingKeystrokeP99Ms: 30,
  readingKeystrokeMaxMs: 400,
  coreStallMaxMs: 120,
  coreStallCount: 3,
  bulkStallMaxMs: 300,
  editSearchableP95Ms: 90,
  editSearchableMaxMs: 95,
  vaultSearchCommandP95Ms: 8,
  vaultSearchToolP95Ms: 9,
  vaultSearchToolMaxMs: 30,
  describeP95Ms: 8,
  describeMaxMs: 20,
  ...NO_DESCRIBE_SPLIT,
  rebuildMs: 20_000,
  reopenFirstAnswerMs: 1_500,
  reopenComparedMs: 10_000,
  memoryMb: 130,
};

const FILE = budgetsFile([
  { id: "search.query.100k.mid", limit: 30 },
  { id: "search.query.100k.weak", limit: 80 },
  { id: "mcp.read.p95", limit: 10 },
  { id: "search.describe.100k", limit: 100 },
  { id: "search.memory.100k", limit: 150, unit: "MB" },
  { id: "search.edit-searchable", limit: 200 },
  { id: "search.rebuild.100k.weak", limit: 120_000 },
  { id: "search.reopen.first-answer.100k", limit: 5_000 },
  { id: "search.reopen.compared.100k", limit: 60_000 },
]);

Deno.test("bench search worker: a run within every budget misses none, the slowest loaded keystroke aside", () => {
  assertEquals(checkBudgets(FILE, WITHIN), []);
});

Deno.test("bench search worker: each figure over its budget is named with what was measured", () => {
  // Every figure is one tenth over its limit, so each budget is named once, in the order checked.
  assertEquals(
    checkBudgets(FILE, {
      ...WITHIN,
      idleKeystrokeP95Ms: 31,
      idleKeystrokeMaxMs: 81,
      readingKeystrokeP95Ms: 31,
      readingKeystrokeP99Ms: 81,
      vaultSearchCommandP95Ms: 31,
      vaultSearchToolP95Ms: 10.1,
      describeP95Ms: 100.1,
      editSearchableP95Ms: 201,
      rebuildMs: 120_001,
      reopenFirstAnswerMs: 5_001,
      reopenComparedMs: 60_001,
      memoryMb: 150.1,
    }),
    [
      "a keystroke with every board read: search.query.100k.mid: 31 ms against 30 ms",
      "a keystroke with every board read: search.query.100k.weak: 81 ms against 80 ms",
      "a keystroke while boards are read and edits land: search.query.100k.mid: 31 ms against 30 ms",
      "a keystroke while boards are read and edits land: search.query.100k.weak: 81 ms against 80 ms",
      "vault_search with every board read: search.query.100k.mid: 31 ms against 30 ms",
      "vault_search with every board read: mcp.read.p95: 10.1 ms against 10 ms",
      "the page's search.describe with every board read: search.describe.100k: 100.1 ms against 100 ms",
      "the worker: search.memory.100k: 150.1 MB against 150 MB",
      "the worker: search.edit-searchable: 201 ms against 200 ms",
      "the worker: search.rebuild.100k.weak: 120001 ms against 120000 ms",
      "the worker: search.reopen.first-answer.100k: 5001 ms against 5000 ms",
      "the worker: search.reopen.compared.100k: 60001 ms against 60000 ms",
    ],
  );
});

Deno.test("bench search worker: nothing measured is a miss, never a pass", () => {
  const nothing = {
    ...WITHIN,
    idleKeystrokeP95Ms: Number.NaN,
    memoryMb: Number.NaN,
    reopenFirstAnswerMs: Number.NaN,
  };
  const misses = checkBudgets(FILE, nothing);
  assertEquals(misses.length, 3);
  assert(misses.some((line) => line.includes("memory was not measured")));
});

Deno.test("bench search worker: a budgets file missing an id names it", () => {
  const without = budgetsFile([
    { id: "search.query.100k.mid", limit: 30 },
    { id: "search.query.100k.weak", limit: 80 },
    { id: "mcp.read.p95", limit: 10 },
    { id: "search.describe.100k", limit: 100 },
    { id: "search.memory.100k", limit: 150, unit: "MB" },
    { id: "search.edit-searchable", limit: 200 },
    { id: "search.rebuild.100k.weak", limit: 120_000 },
  ]);
  assertEquals(checkBudgets(without, WITHIN), [
    "the worker: search.reopen.first-answer.100k has no budget",
    "the worker: search.reopen.compared.100k has no budget",
  ]);
  assertEquals(checkBudgets({}, WITHIN).length, 12);
});

Deno.test("bench search worker: the real budgets file holds every budget it checks", async () => {
  assertEquals(checkBudgets(await readBudgetsFile(), WITHIN), []);
});

Deno.test("bench search worker: a corpus block becomes the call a person's edit makes", () => {
  // The corpus calls a text block "text" and the board `textBlock`; a frame keeps its title.
  const text = addCall({ id: "block-3", board: "board-3", kind: "text", title: "", text: "hi" }, 3);
  assertEquals(text.command, "board.block.add");
  assertEquals(text.input, {
    block: {
      id: "block-3",
      kind: "textBlock",
      x: 1020,
      y: 0,
      w: 320,
      h: 180,
      text: "hi",
    },
  });
  const frame = addCall({ id: "f", board: "b", kind: "frame", title: "Name", text: "x" }, 41);
  assertEquals(frame.input, {
    block: {
      id: "f",
      kind: "frame",
      x: 340,
      y: 200,
      w: 320,
      h: 180,
      text: "x",
      title: "Name",
    },
  });
});

Deno.test("bench search worker: each edit's word is new, lower case letters, and no corpus word", () => {
  const words = Array.from({ length: 200 }, (_, at) => newWord(at));
  assertEquals(new Set(words).size, 200);
  assert(words.every((word) => /^kestrel[a-z]+$/.test(word)));
});

Deno.test("bench search worker: a small run on an encrypted vault measures every phase too", async () => {
  const measured = await run(400, 4, true);
  assertEquals(measured.blocks, 400);
  for (
    const figure of [
      measured.idleKeystrokeP95Ms,
      measured.editSearchableP95Ms,
      measured.rebuildMs,
      measured.reopenFirstAnswerMs,
      measured.reopenComparedMs,
    ]
  ) assert(Number.isFinite(figure) && figure > 0);
});

Deno.test("bench search worker: a small run through the core measures every phase", async () => {
  const measured = await run(400, 4);
  assertEquals(measured.blocks, 400);
  assertEquals(measured.boards, 4);
  // Times are held to their budgets by `deno task benchmark:search-worker`, not here.
  for (
    const figure of [
      measured.idleKeystrokeP95Ms,
      measured.editSearchableP95Ms,
      measured.rebuildMs,
      measured.reopenFirstAnswerMs,
      measured.reopenComparedMs,
    ]
  ) assert(Number.isFinite(figure) && figure > 0);
  // The test runs without `--expose-gc`: the worker cannot collect, so memory is not a figure.
  assert(Number.isNaN(measured.memoryMb) || measured.memoryMb > 0);
});
