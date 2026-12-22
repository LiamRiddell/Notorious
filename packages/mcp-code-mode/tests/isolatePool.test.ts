/**
 * @module
 * The loader's ready isolates (ADR-0413): a host whose run ended cleanly is taken back and serves
 * the next run with a fresh isolate, so nothing one script leaves behind (a global, a polluted
 * prototype, a replaced `Math.random`) reaches the next; a host whose run ended badly, or that
 * served all its runs, is ended and never handed out again; two runs are never handed one host; a
 * host that stays silent or reports a permission when asked for its next isolate is ended and
 * replaced while runs carry on; and a pool closed while hosts start leaves none running.
 */
import { assert, assertEquals, assertNotStrictEquals, assertStrictEquals } from "@std/assert";
import {
  DEFAULT_LIMITS,
  IsolateLoader,
  IsolatePool,
  RUNS_PER_HOST,
  type StartedIsolate,
} from "../module.ts";
import { FakeBoard } from "./fakeBindings.ts";
import { faulty, until } from "./childFixtures.ts";

/**
 * Takes a host and hands it back as a run that ended `clean` would, or badly.
 */
async function takeAndGive(pool: IsolatePool, clean: boolean): Promise<StartedIsolate> {
  const host = await pool.take();
  host.ran();
  pool.give(host, clean ? "clean" : "ended");
  return host;
}

/**
 * Enough children that the supervisor's bound is not what a test is about.
 */
const MANY = { maxChildren: 6 };

Deno.test("isolate pool: a host whose run ended cleanly serves the next run", async () => {
  const pool = new IsolatePool(undefined, 2, MANY);
  try {
    await until(() => pool.waiting === 2);
    const first = await takeAndGive(pool, true);
    await until(() => pool.waiting === 2);
    assertStrictEquals(await pool.take(), first);
  } finally {
    await pool.close();
  }
});

Deno.test("isolate pool: a host whose run ended badly, or that served all its runs, is ended", async () => {
  const pool = new IsolatePool(undefined, 2, MANY);
  try {
    await until(() => pool.waiting === 2);
    const failed = await takeAndGive(pool, false);
    await until(() => pool.waiting === 2);
    const next = await pool.take();
    assertNotStrictEquals(next, failed);
    for (let run = 0; run < RUNS_PER_HOST; run += 1) next.ran();
    assert(next.spent);
    pool.give(next, "clean");
    await until(() => pool.waiting === 2);
    assertNotStrictEquals(await pool.take(), next);
  } finally {
    await pool.close();
  }
});

Deno.test("isolate pool: two runs at once are never handed one host", async () => {
  const pool = new IsolatePool(undefined, 1, MANY);
  try {
    const [one, two, three] = await Promise.all([pool.take(), pool.take(), pool.take()]);
    assert(one !== two && two !== three && one !== three);
    for (const host of [one, two, three]) pool.give(host, "ended");
  } finally {
    await pool.close();
  }
});

Deno.test("isolate pool: nothing a script leaves behind reaches the next script on the same host", async () => {
  const loader = new IsolateLoader({ spares: 2 });
  try {
    const board = new FakeBoard();
    for (let run = 0; run < 6; run += 1) {
      const result = await loader.run(
        `const seen = [typeof leaked, ({}).polluted ?? null, Math.random() === 7];
        globalThis.leaked = 41;
        Object.prototype.polluted = "yes";
        Math.random = () => 7;
        return seen;`,
        board.bindings(),
      );
      assertEquals(result.returned, ["undefined", null, false], JSON.stringify(result.error));
    }
  } finally {
    await loader.close();
  }
});

Deno.test("isolate pool: a canceled run's host is ended, and the next run is fresh", async () => {
  const loader = new IsolateLoader({ spares: 2 });
  try {
    const stopped = await loader.run(
      "globalThis.leaked = 1; await new Promise(() => {});",
      new FakeBoard().bindings(),
      { limits: { ...DEFAULT_LIMITS, wallMs: 300 } },
    );
    assertEquals(stopped.error?.code, "codemode.wall-time");
    const next = await loader.run("return typeof leaked", new FakeBoard().bindings());
    assertEquals(next.returned, "undefined", JSON.stringify(next.error));
  } finally {
    await loader.close();
  }
});

for (const fault of ["stuck", "grantedLater"]) {
  Deno.test(`isolate pool: a host that is ${fault} when asked for its next isolate is ended and replaced`, async () => {
    const pool = new IsolatePool(faulty(fault), 2, MANY);
    try {
      await until(() => pool.waiting === 2);
      const first = await takeAndGive(pool, true);
      // The host is ended once its prepare fails, and a new one waits in its place.
      await until(() => pool.waiting === 2, 5_000);
      assertNotStrictEquals(await pool.take(), first);
    } finally {
      await pool.close();
    }
  });
}

Deno.test("isolate pool: a pool closed while hosts start leaves none running", async () => {
  const pool = new IsolatePool(undefined, 3, MANY);
  await pool.close();
  assertEquals(pool.waiting, 0);
});
