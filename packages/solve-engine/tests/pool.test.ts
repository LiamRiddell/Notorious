import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import { NO_RATES, poolSize, type SolveChannel, SolvePool, workerFor } from "../module.ts";
import { ratesFetched } from "./ratesFixture.ts";
import { FormatError } from "@notorious/validation/errors";

/**
 * A fake worker that answers each note with its text's length, after `delay` ms.
 */
function fakeWorker(log: string[], delay = 0): SolveChannel {
  return {
    call: (message) =>
      new Promise((resolve) =>
        setTimeout(() => {
          log.push(String(message["text"]));
          resolve({
            type: "solve.result",
            lines: [{ line: 0, text: String(String(message["text"]).length), error: false }],
          });
        }, delay)
      ),
    close: () => void log.push("closed"),
  };
}

Deno.test("solve pool: a note always goes to the same worker, and workers start when needed", async () => {
  const started: number[] = [];
  const pool = new SolvePool(() => {
    started.push(started.length);
    return Promise.resolve(fakeWorker([]));
  }, 3);
  assertEquals(started.length, 0);
  await pool.evaluate("n1", "ab");
  await pool.evaluate("n1", "abc");
  assertEquals(started.length, 1);
  assertEquals(workerFor("n1", 3), workerFor("n1", 3));
  assert(workerFor("anything", 1) === 0);
  await pool.close();
});

Deno.test("solve pool: an older text overtaken by a newer one gives no result", async () => {
  const log: string[] = [];
  const pool = new SolvePool(() => Promise.resolve(fakeWorker(log, 5)), 1);
  const older = pool.evaluate("n1", "2 x 6");
  const newer = pool.evaluate("n1", "2 x 64");
  assertEquals(await older, null);
  assertEquals((await newer)?.[0]?.text, "6");
  await pool.close();
  assertEquals(await pool.evaluate("n1", "x"), null, "a closed pool works out nothing");
  assert(log.includes("closed"));
});

Deno.test("solve pool: sized to the machine, leaving room for the window and the core", () => {
  assertEquals(poolSize(1), 1);
  assertEquals(poolSize(4), 2);
  assertEquals(poolSize(16), 4);
  assertEquals(poolSize(16, 8), 8);
  assertEquals(poolSize(Number.NaN), 1);
});

/**
 * A pool of one worker that answers every note with `answer`.
 */
function answering(answer: Readonly<Record<string, unknown>>): SolvePool {
  return new SolvePool(
    () => Promise.resolve({ call: () => Promise.resolve(answer), close: () => {} }),
    1,
  );
}

Deno.test("solve pool: an answer the worker got wrong is refused by the field at fault", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ type: "solve.result" }, 'solve.result: missing field "lines"'],
    [{ lines: "48" }, "solve.result.lines: must be a list"],
    [{ lines: [{ line: -1, text: "4", error: false }] }, "solve.result.lines[0].line"],
    [{ lines: [{ line: 0, text: "x".repeat(201), error: false }] }, "lines[0].text"],
    [{ lines: [{ line: 0, text: "4", error: "no" }] }, "lines[0].error: must be true or false"],
    [{ lines: [{ line: 0, text: "4", error: false, html: "<b>" }] }, 'unexpected field "html"'],
  ];
  for (const [answer, message] of cases) {
    const pool = answering(answer);
    await assertRejects(() => pool.evaluate("n1", "2 * 2"), FormatError, message);
    await pool.close();
  }
  // A well formed answer with no lines, and one at the limits, are read.
  const empty = answering({ lines: [] });
  assertEquals(await empty.evaluate("n1", ""), []);
  await empty.close();
  const edge = answering({ lines: [{ line: 100_000, text: "x".repeat(200), error: true }] });
  assertEquals((await edge.evaluate("n1", "x"))?.[0]?.line, 100_000);
  await edge.close();
});

Deno.test("solve pool: an answer the worker got wrong is a FormatError from the Solve worker", async () => {
  const pool = answering({ lines: "48" });
  const error = await assertRejects(() => pool.evaluate("n1", "2 * 2"), FormatError);
  assertEquals([error.code, error.part, error.severity], [
    "data.malformed",
    "solve-worker",
    "refusal",
  ]);
  await pool.close();
});

Deno.test("solve pool: hostile: an inherited or smuggled answer is never read", async () => {
  await expectPrototypeUntouched(async () => {
    const inherited = answering(Object.create({ lines: [] }));
    await assertRejects(() => inherited.evaluate("n1", "x"), FormatError, "must be a plain object");
    await inherited.close();
    const smuggled = answering(
      JSON.parse('{"lines":[{"line":0,"text":"4","error":false,"__proto__":{"x":1}}]}'),
    );
    await assertRejects(() => smuggled.evaluate("n1", "x"), FormatError, '"__proto__"');
    await smuggled.close();
  });
});

Deno.test("solve pool: a note's Total comes with its results only when the worker sends one", async () => {
  const lines = [{ line: 0, text: "2.00 km", error: false }];
  const summed = answering({ lines, total: "2.30 km" });
  assertEquals(await summed.work("n1", "2 km\n300 m"), { lines, total: "2.30 km" });
  assertEquals(await summed.evaluate("n1", "2 km\n300 m"), lines, "results alone, as before");
  await summed.close();
  const plain = answering({ lines });
  const answer = await plain.work("n1", "2 km");
  assertEquals(answer, { lines });
  assertEquals(answer !== null && Object.hasOwn(answer, "total"), false);
  await plain.close();
  // Boundary: the longest Total is read.
  const longest = answering({ lines, total: "x".repeat(200) });
  assertEquals((await longest.work("n1", "x"))?.total?.length, 200);
  await longest.close();
});

Deno.test("solve pool: a Total the worker got wrong is refused by the field at fault", async () => {
  const lines = [{ line: 0, text: "2.00 km", error: false }];
  const cases: [Record<string, unknown>, string][] = [
    [{ lines, total: "" }, "solve.result.total"],
    [{ lines, total: "x".repeat(201) }, "solve.result.total"],
    [{ lines, total: 5 }, "solve.result.total"],
    [{ lines, total: null }, "solve.result.total"],
    [{ lines, total: ["5 km"] }, "solve.result.total"],
  ];
  for (const [answer, message] of cases) {
    const pool = answering(answer);
    await assertRejects(() => pool.work("n1", "2 km"), FormatError, message);
    await pool.close();
  }
});

/**
 * A fake worker that notes every message it is sent and answers each as a worker would.
 */
function recordingWorker(sent: Readonly<Record<string, unknown>>[]): SolveChannel {
  return {
    call: (message) => {
      sent.push(message);
      return Promise.resolve(
        message.type === "solve.rates"
          ? { type: "solve.rates.set" }
          : { type: "solve.result", lines: [] },
      );
    },
    close: () => {},
  };
}

Deno.test("solve pool: every worker holds the rates, a new one before its first note", async () => {
  const sent: Readonly<Record<string, unknown>>[][] = [];
  const pool = new SolvePool(() => {
    const log: Readonly<Record<string, unknown>>[] = [];
    sent.push(log);
    return Promise.resolve(recordingWorker(log));
  }, 2);
  const rates = ratesFetched();
  // Rates set before any worker runs start no worker.
  await pool.setRates({ rates, allowed: true });
  assertEquals(sent.length, 0);
  assertEquals(pool.rates, { rates, allowed: true });
  await pool.evaluate("n1", "$1 in GBP");
  assertEquals(sent[0]?.map((message) => message["type"]), ["solve.rates", "solve.evaluate"]);
  assertEquals(sent[0]?.[0]?.["rates"], rates);
  // Rates set later reach the running worker.
  await pool.setRates(NO_RATES);
  assertEquals(sent[0]?.at(-1), { type: "solve.rates", rates: null, allowed: false });
  await pool.close();
  await pool.setRates({ rates, allowed: true });
  assertEquals(sent[0]?.length, 3, "a closed pool sends nothing");
});

Deno.test("solve pool: a worker that refuses its rates still works out notes", async () => {
  const pool = new SolvePool(
    () =>
      Promise.resolve({
        call: (message) =>
          message.type === "solve.rates"
            ? Promise.reject(new Error("invalid_message"))
            : Promise.resolve({ type: "solve.result", lines: [] }),
        close: () => {},
      }),
    1,
  );
  assertEquals(await pool.evaluate("n1", "12 * 4"), []);
  await pool.setRates({ rates: ratesFetched(), allowed: true });
  assertEquals(await pool.evaluate("n1", "12 * 5"), []);
  await pool.close();
});

/**
 * A fake worker that holds each note until the test lets it go, so the test decides what is
 * waiting while a note is being worked out. `sent` gets each note's text as it reaches the worker.
 */
function gatedWorker(sent: string[], gates: (() => void)[]): SolveChannel {
  return {
    call: (message) => {
      if (message.type !== "solve.evaluate") return Promise.resolve({ type: "solve.rates.set" });
      sent.push(`${String(message["note"])}:${String(message["text"])}`);
      return new Promise((resolve) => {
        gates.push(() => resolve({ type: "solve.result", lines: [] }));
      });
    },
    close: () => {},
  };
}

/**
 * Lets the oldest held note go, once the worker has it, and waits for the pool to send the next.
 */
async function release(gates: (() => void)[]): Promise<void> {
  for (let tries = 0; gates.length === 0 && tries < 50; tries++) await Promise.resolve();
  gates.shift()?.();
  for (let tries = 0; tries < 20; tries++) await Promise.resolve();
}

/**
 * A pool of one gated worker, with what it was sent and its gates.
 */
function gatedPool(): { pool: SolvePool; sent: string[]; gates: (() => void)[] } {
  const sent: string[] = [];
  const gates: (() => void)[] = [];
  return { pool: new SolvePool(() => Promise.resolve(gatedWorker(sent, gates)), 1), sent, gates };
}

Deno.test("solve pool: a typed note goes before the notes of a board that is opening", async () => {
  const { pool, sent, gates } = gatedPool();
  const answers = [
    pool.evaluate("b1", "1", "background"),
    pool.evaluate("b2", "2", "background"),
    pool.evaluate("v1", "3", "visible"),
    pool.evaluate("t1", "4", "typing"),
  ];
  // b1 was taken at once; the rest waited, and leave by priority.
  for (let note = 0; note < 4; note++) await release(gates);
  assertEquals(sent, ["b1:1", "t1:4", "v1:3", "b2:2"]);
  assertEquals(await Promise.all(answers), [[], [], [], []]);
  await pool.close();
});

Deno.test("solve pool: a text overtaken while it waited is never sent", async () => {
  const { pool, sent, gates } = gatedPool();
  const busy = pool.evaluate("other", "x", "typing");
  const typed = ["2", "2 *", "2 * 3"].map((text) => pool.evaluate("n1", text, "typing"));
  await release(gates);
  await release(gates);
  assertEquals(sent, ["other:x", "n1:2 * 3"], "only the newest text reached the worker");
  assertEquals(await busy, []);
  assertEquals(await Promise.all(typed), [null, null, []]);
  await pool.close();
});

Deno.test("solve pool: a waiting note that comes on screen moves up, never down", async () => {
  const { pool, sent, gates } = gatedPool();
  const answers = ["b0", "b1", "b2"].map((note) => pool.evaluate(note, note, "background"));
  pool.prioritize("b2", "visible");
  pool.prioritize("b2", "background");
  // Boundary: a note not waiting, and one already worked out, are left alone.
  pool.prioritize("absent", "typing");
  pool.prioritize("b0", "typing");
  for (let note = 0; note < 3; note++) await release(gates);
  assertEquals(sent, ["b0:b0", "b2:b2", "b1:b1"]);
  await Promise.all(answers);
  await pool.close();
});

Deno.test("solve pool: closing answers every waiting note null", async () => {
  const { pool, sent, gates } = gatedPool();
  const first = pool.evaluate("n1", "1", "typing");
  const waiting = ["n2", "n3"].map((note) => pool.evaluate(note, "2", "background"));
  for (let tries = 0; gates.length === 0 && tries < 50; tries++) await Promise.resolve();
  const closed = pool.close();
  assertEquals(await Promise.all(waiting), [null, null]);
  gates.shift()?.();
  await closed;
  assertEquals(await first, null, "the note in flight when the pool closed shows nothing");
  assertEquals(sent, ["n1:1"]);
  pool.prioritize("n1", "typing");
});

Deno.test("solve pool: a note that fails does not hold up the notes behind it", async () => {
  let calls = 0;
  const pool = new SolvePool(
    () =>
      Promise.resolve({
        call: (message) => {
          if (message.type !== "solve.evaluate") return Promise.resolve({});
          calls++;
          return calls === 1
            ? Promise.reject(new Error("timeout"))
            : Promise.resolve({ type: "solve.result", lines: [] });
        },
        close: () => {},
      }),
    1,
  );
  const failing = pool.evaluate("n1", "1");
  const behind = pool.evaluate("n2", "2", "background");
  await assertRejects(() => failing, Error, "timeout");
  assertEquals(await behind, []);
  await pool.close();
});

Deno.test("solve pool: hostile: prototype words as notes queue and answer like any other", async () => {
  await expectPrototypeUntouched(async () => {
    const { pool, sent, gates } = gatedPool();
    const answers = ["__proto__", "constructor", "toString"].map((note) =>
      pool.evaluate(note, note, "background")
    );
    pool.prioritize("toString", "typing");
    for (let note = 0; note < 3; note++) await release(gates);
    assertEquals(sent, ["__proto__:__proto__", "toString:toString", "constructor:constructor"]);
    assertEquals(await Promise.all(answers), [[], [], []]);
    await pool.close();
  });
});

Deno.test("solve pool: suggestions go to the note's worker without waiting in its queue", async () => {
  const sent: string[] = [];
  const gates: (() => void)[] = [];
  const worker = gatedWorker(sent, gates);
  // A worker that answers a suggestion at once and holds each note until it is let go.
  const pool = new SolvePool(
    () =>
      Promise.resolve({
        call: (message, transfer, timeout) =>
          message.type === "solve.suggest"
            ? Promise.resolve({
              type: "solve.suggestions",
              id: 1,
              from: 0,
              words: [{ label: `${String(message["text"])}ights`, kind: "name" }],
            })
            : worker.call(message, transfer, timeout),
        close: () => {},
      }),
    1,
  );
  // While one note is worked out and another waits, a suggestion is still answered.
  const busy = pool.evaluate("n1", "flights = 2", "typing");
  const waiting = pool.evaluate("n2", "x", "background");
  const offered = await pool.suggest("n2", 0, "fl", 2);
  assertEquals(offered, { from: 0, words: [{ label: "flights", kind: "name" }] });
  await release(gates);
  await release(gates);
  assertEquals(await Promise.all([busy, waiting]), [[], []]);
  await pool.close();
  assertEquals(await pool.suggest("n1", 0, "fl", 2), { from: 0, words: [] }, "closed: nothing");
});

Deno.test("solve pool: suggestions the worker got wrong are refused by the field at fault", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ words: [] }, 'missing field "from"'],
    [{ from: 0, words: [{ label: "", kind: "name" }] }, "words[0].label"],
    [{ from: 0, words: [{ label: "x", kind: "spell" }] }, "words[0].kind"],
    [{ from: 0, words: [{ label: "x", kind: "unit", html: "<b>" }] }, 'unexpected field "html"'],
    [{ from: 0, words: Array.from({ length: 51 }, () => ({ label: "x", kind: "unit" })) }, "words"],
    [{ from: -1, words: [] }, "from"],
  ];
  for (const [answer, message] of cases) {
    const pool = answering(answer);
    await assertRejects(() => pool.suggest("n1", 0, "x", 1), FormatError, message);
    await pool.close();
  }
  await expectPrototypeUntouched(async () => {
    const smuggled = answering(
      JSON.parse('{"from":0,"words":[{"label":"x","kind":"unit","__proto__":{"x":1}}]}'),
    );
    await assertRejects(() => smuggled.suggest("n1", 0, "x", 1), FormatError, '"__proto__"');
    await smuggled.close();
    // Beside the words, a field the pool does not read is left behind, never copied.
    const beside = answering(JSON.parse('{"from":0,"words":[],"__proto__":{"x":1}}'));
    assertEquals(Object.keys(await beside.suggest("n1", 0, "x", 1)), ["from", "words"]);
    await beside.close();
  });
});

Deno.test("solve pool: colors go to the note's worker without waiting in its queue (ADR-0162)", async () => {
  const sent: string[] = [];
  const gates: (() => void)[] = [];
  const worker = gatedWorker(sent, gates);
  // A worker that answers a question about colors at once and holds each note until it is let go.
  const pool = new SolvePool(
    () =>
      Promise.resolve({
        call: (message, transfer, timeout) =>
          message.type === "solve.tokens"
            ? Promise.resolve({
              type: "solve.tokens.read",
              id: 1,
              lines: [{ line: 4, tokens: [{ from: 0, to: 1, category: "number" }] }],
            })
            : worker.call(message, transfer, timeout),
        close: () => {},
      }),
    1,
  );
  const busy = pool.evaluate("n1", "flights = 2", "typing");
  const waiting = pool.evaluate("n2", "x", "background");
  const parts = await pool.tokens("n2", [{ line: 4, text: "2 km" }]);
  assertEquals(parts, { lines: [{ line: 4, tokens: [{ from: 0, to: 1, category: "number" }] }] });
  await release(gates);
  await release(gates);
  assertEquals(await Promise.all([busy, waiting]), [[], []]);
  await pool.close();
  assertEquals(await pool.tokens("n1", [{ line: 0, text: "2" }]), { lines: [] }, "closed: none");
});

Deno.test("solve pool: colors the worker got wrong are refused by the field at fault", async () => {
  const part = { from: 0, to: 1, category: "number" };
  const cases: [Record<string, unknown>, string][] = [
    [{}, 'missing field "lines"'],
    [{ lines: [{ line: -1, tokens: [] }] }, "lines[0].line"],
    [{ lines: [{ line: 0, tokens: [{ ...part, category: "Number" }] }] }, "tokens[0].category"],
    [{ lines: [{ line: 0, tokens: [{ ...part, category: "" }] }] }, "tokens[0].category"],
    [{ lines: [{ line: 0, tokens: [{ ...part, to: 2_001 }] }] }, "tokens[0].to"],
    [{ lines: [{ line: 0, tokens: [{ ...part, html: "<b>" }] }] }, 'unexpected field "html"'],
    [{ lines: [{ line: 0, tokens: Array.from({ length: 1_001 }, () => part) }] }, "tokens"],
    [{ lines: Array.from({ length: 201 }, () => ({ line: 0, tokens: [] })) }, "lines"],
  ];
  for (const [answer, message] of cases) {
    const pool = answering(answer);
    await assertRejects(() => pool.tokens("n1", []), FormatError, message);
    await pool.close();
  }
  await expectPrototypeUntouched(async () => {
    const smuggled = answering(
      JSON.parse('{"lines":[{"line":0,"tokens":[],"__proto__":{"x":1}}]}'),
    );
    await assertRejects(() => smuggled.tokens("n1", []), FormatError, '"__proto__"');
    await smuggled.close();
  });
});
