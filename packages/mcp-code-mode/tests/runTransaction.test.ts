/**
 * @module
 * Running a script through a `RunTransaction` (ADR-0413 decisions 7 and 8), with a stand-in
 * transaction over the isolate tests' in-memory board: a script that ends well is committed once
 * with its note; one that throws, reaches a limit or is canceled is dropped and never committed; a
 * preview is answered and dropped; a commit the board refuses is answered with its reason; and a
 * transaction that throws is a logged fault, answered as nothing applied, never a crash.
 */
import { assert, assertEquals } from "@std/assert";
import {
  IsolateLoader,
  NO_DIFFERENCE,
  type RunChange,
  type RunDifference,
  runInTransaction,
  type RunTransaction,
  type TransactionAnswer,
} from "../module.ts";
import { BOARD, FakeBoard } from "./fakeBindings.ts";

/**
 * A stand-in transaction recording each step it is asked for.
 */
class RecordingTransaction implements RunTransaction {
  readonly steps: string[] = [];
  readonly board = new FakeBoard();
  readonly bindings = this.board.bindings();
  commitAnswer: TransactionAnswer<RunChange | null> = {
    ok: true,
    value: { board: BOARD, seq: 7, created: [] },
  };
  fail = false;

  commit(note: string | null): Promise<TransactionAnswer<RunChange | null>> {
    this.steps.push(`commit ${note ?? "null"}`);
    if (this.fail) return Promise.reject(new RangeError("the board went away"));
    return Promise.resolve(this.commitAnswer);
  }

  preview(): Promise<TransactionAnswer<RunDifference>> {
    this.steps.push("preview");
    return Promise.resolve({ ok: true, value: { ...NO_DIFFERENCE, board: BOARD, edits: 1 } });
  }

  drop(): Promise<void> {
    this.steps.push("drop");
    return Promise.resolve();
  }
}

const ADD =
  `await notorious.board("${BOARD}").block.add({ block: { id: "s", kind: "sticky", x: 0, y: 0, w: 160, h: 160 } });`;

/**
 * Runs `script` through a fresh recording transaction with `options`.
 */
async function through(
  script: string,
  options: Parameters<typeof runInTransaction>[3] = {},
  setUp: (transaction: RecordingTransaction) => void = () => {},
) {
  const loader = new IsolateLoader({ spare: false });
  const transaction = new RecordingTransaction();
  setUp(transaction);
  try {
    return { run: await runInTransaction(loader, script, transaction, options), transaction };
  } finally {
    await loader.close();
  }
}

Deno.test("run transaction: a script that ends well is committed once with its note", async () => {
  const { run, transaction } = await through(ADD, { note: "one sticky" });
  assert(run.ok, JSON.stringify(run));
  assertEquals(run.change?.seq, 7);
  assertEquals(transaction.steps, ["commit one sticky"]);
});

Deno.test("run transaction: a script that throws or reaches a limit is dropped, never committed", async () => {
  const thrown = await through(`${ADD}\nthrow new Error("halfway");`);
  assertEquals(thrown.run.ok, false);
  assertEquals(thrown.transaction.steps, ["drop"]);
  const spinning = await through("while (true) {}", { limits: { cpuMs: 50 } });
  assertEquals(spinning.run.result.error?.code, "codemode.cpu-time");
  assertEquals(spinning.transaction.steps, ["drop"]);
});

Deno.test("run transaction: a canceled script is dropped", async () => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 100);
  const { run, transaction } = await through(
    `while (true) { await notorious.board("${BOARD}").block.read({}); }`,
    { signal: stop.signal },
  );
  clearTimeout(timer);
  assertEquals(run.result.error?.code, "codemode.canceled");
  assertEquals(transaction.steps, ["drop"]);
});

Deno.test("run transaction: a preview is answered and dropped, never committed", async () => {
  const { run, transaction } = await through(ADD, { preview: true });
  assert(run.ok);
  assertEquals(run.difference?.edits, 1);
  assertEquals(transaction.steps, ["preview", "drop"]);
});

Deno.test("run transaction: a refused commit says why, and a throwing one is a fault answered as nothing applied", async () => {
  const refused = await through(ADD, {}, (transaction) => {
    transaction.commitAnswer = { ok: false, error: { code: "stale", message: "changed" } };
  });
  assertEquals([refused.run.ok, refused.run.refused?.code], [false, "stale"]);
  const thrown = await through(ADD, {}, (transaction) => {
    transaction.fail = true;
  });
  assertEquals([thrown.run.ok, thrown.run.refused?.code], [false, "invalid"]);
  assertEquals(thrown.transaction.steps, ["commit null", "drop"]);
});
