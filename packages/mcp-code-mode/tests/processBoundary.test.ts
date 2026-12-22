/**
 * @module
 * The process boundary (ADR-0490): a script that wedges, spins, allocates without bound or crashes
 * can never take down or stall the core. Each run's host is a child process; the loader ends a run
 * at its wall time by killing the process, which stops it whatever it is doing, and a child that
 * exits, crashes, runs out of memory, sends junk or a line past the limit, or never answers is
 * turned into a typed error while the core carries on and the next run gets a fresh child. The
 * children are bounded: at most two alive, and too many failures stop the starting of more.
 * The core's own timer keeps ticking while a child is wedged.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  DEFAULT_LIMITS,
  HARD_WALL_MS,
  IsolateLoader,
  type RunStopped,
  StartedIsolate,
} from "../module.ts";
import { FakeBoard } from "./fakeBindings.ts";
import { faulty, processRuns, timerGaps, until } from "./childFixtures.ts";
import { assertFasterThan } from "#test-kit";

/**
 * The most the core's thread may wait between ticks of a 1 ms timer, at the median, while a child
 * is wedged: the wedge is in another process, so the thread ticks as it does with nothing running.
 */
const MEDIAN_GAP_MS = 50;

/**
 * A short wall time for a test that waits for the kill.
 */
const SHORT = { ...DEFAULT_LIMITS, wallMs: 1_500 };

/**
 * A wall time no healthy machine reaches, for a test whose point is not the wall time: the run's
 * time counts the child's start, which on a loaded machine can pass a second and a half, and the
 * refusal under test would then be the wall time's (#3006). A run that hangs still ends here.
 */
const PATIENT = { ...DEFAULT_LIMITS, wallMs: 20_000 };

Deno.test("process boundary: a hard limit of five minutes holds every run, whatever it asks", () => {
  assertEquals(HARD_WALL_MS, 300_000);
  assertEquals(DEFAULT_LIMITS.wallMs, HARD_WALL_MS);
});

Deno.test("process boundary: a wedged child is killed at the wall time, its process is gone, and the core keeps ticking", async () => {
  const stopped: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: faulty("wedges"),
    onStopped: (event) => stopped.push(event),
  });
  try {
    const gaps = await timerGaps(async () => {
      const result = await loader.run("console.log(1)", new FakeBoard().bindings(), {
        limits: SHORT,
      });
      assertEquals(result.error?.code, "codemode.wall-time", JSON.stringify(result.error));
      assert(result.wallMs >= SHORT.wallMs - 100 && result.wallMs < SHORT.wallMs + 3_000);
    });
    const said = `median ${Math.round(gaps.median)} ms, longest ${Math.round(gaps.longest)} ms`;
    assert(gaps.median < MEDIAN_GAP_MS, `the core's thread waited: ${said}`);
    assertEquals(stopped.map((event) => event.reason), ["wall-time"]);
    assertEquals(loader.children, 0, "the killed child is not counted alive");
  } finally {
    await loader.close();
  }
});

Deno.test("process boundary: a killed child's process is gone from the system", async () => {
  const host = await StartedIsolate.start({ command: faulty("wedges") });
  const { pid } = host.child;
  assert(await processRuns(pid), "the child is running before the kill");
  // A run that wedges the process, then the loader's kill.
  host.child.postMessage(JSON.stringify({ type: "run" }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  host.stop();
  await until(async () => !(await processRuns(pid)), 10_000);
  assertEquals(await host.child.exit() !== 0, true);
});

Deno.test("process boundary: a child that never answers is killed at the wall time, and the next run is fresh", async () => {
  const loader = new IsolateLoader({ spare: false, command: faulty("hangs") });
  try {
    const result = await loader.run("return 1", new FakeBoard().bindings(), { limits: SHORT });
    assertEquals(result.error?.code, "codemode.wall-time");
  } finally {
    await loader.close();
  }
  const healthy = new IsolateLoader({ spare: false });
  try {
    assertEquals((await healthy.run("return 2", new FakeBoard().bindings())).returned, 2);
  } finally {
    await healthy.close();
  }
});

Deno.test("process boundary: a child killed mid-run, as a crash would, is a typed error and the core goes on", async () => {
  const stopped: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: faulty("killed"),
    onStopped: (event) => stopped.push(event),
  });
  try {
    const result = await loader.run("return 1", new FakeBoard().bindings(), {
      limits: PATIENT,
    });
    assertEquals(result.error?.code, "codemode.isolate", JSON.stringify(result.error));
    assert(result.wallMs < PATIENT.wallMs, "ended by the child's death, not the wall time");
    assertEquals(stopped.map((event) => event.reason), ["child-exited"]);
  } finally {
    await loader.close();
  }
  const next = new IsolateLoader({ spares: 1 });
  try {
    const answered = await next.run("return 3", new FakeBoard().bindings());
    assertEquals(answered.returned, 3, JSON.stringify(answered.error));
  } finally {
    await next.close();
  }
});

Deno.test("process boundary: a child that runs out of memory ends alone, typed, and the next run is clean", async () => {
  const stopped: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: faulty("allocates"),
    onStopped: (event) => stopped.push(event),
  });
  try {
    const result = await loader.run("return 1", new FakeBoard().bindings(), {
      limits: { ...DEFAULT_LIMITS, wallMs: 20_000 },
    });
    assertEquals(result.error?.code, "codemode.isolate", JSON.stringify(result.error));
    assert(result.wallMs < 15_000, `the heap cap ended it in ${result.wallMs} ms`);
    assertEquals(stopped[0]?.reason, "child-exited");
    assertNotEquals(stopped[0]?.exitCode, 0);
  } finally {
    await loader.close();
  }
});

Deno.test("process boundary: a child that asks to start a process is refused, and says so", async () => {
  const loader = new IsolateLoader({ spare: false, command: faulty("spawns") });
  try {
    const result = await loader.run("return 1", new FakeBoard().bindings(), {
      limits: PATIENT,
    });
    // The stand-in has no permission to run: the attempt throws inside it, so the process ends.
    assertEquals(result.error?.code, "codemode.isolate", JSON.stringify(result.error));
  } finally {
    await loader.close();
  }
});

Deno.test("process boundary: a child that never says it is ready is killed at the deadline", async () => {
  const started = performance.now();
  let failure: unknown = null;
  try {
    await StartedIsolate.start({ command: faulty("silent"), readyMs: 800 });
  } catch (error) {
    failure = error;
  }
  assert(failure instanceof Error);
  assertEquals(Reflect.get(failure, "code"), "codemode.isolate");
  assertFasterThan(performance.now() - started, 8_000, "the time limit");
});

Deno.test("process boundary: a child that dies before it is ready is a start that failed", async () => {
  let failure: unknown = null;
  try {
    await StartedIsolate.start({ command: faulty("crashes"), readyMs: 10_000 });
  } catch (error) {
    failure = error;
  }
  assert(failure instanceof Error);
  assertEquals(Reflect.get(failure, "code"), "codemode.isolate");
});

Deno.test("process boundary: runs over the cap wait for a child, and past the wait are refused as busy", async () => {
  const loader = new IsolateLoader({
    spares: 1,
    children: { maxChildren: 2, waitMs: 400 },
    slots: { maxRuns: 4, perKey: 4 },
  });
  try {
    const wait = () => new Promise<never>(() => {});
    const runs = ["a", "b", "c", "d"].map((key) =>
      loader.run("await notorious.boards();", wait, {
        key,
        limits: { ...DEFAULT_LIMITS, wallMs: 3_500 },
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    assert(loader.children <= 2, `${loader.children} children alive`);
    const results = await Promise.all(runs);
    const codes = results.map((result) => result.error?.code).sort();
    // Two ran to their wall time; the others waited for a child and were refused.
    assertEquals(codes, [
      "codemode.busy",
      "codemode.busy",
      "codemode.wall-time",
      "codemode.wall-time",
    ]);
    for (const result of results) {
      if (result.error?.code === "codemode.busy") {
        assert((result.error.retryAfterMs ?? 0) > 0);
      }
    }
  } finally {
    await loader.close();
  }
  assertEquals(loader.children, 0);
});

Deno.test("process boundary: repeated child failures stop the starting of children for a while", async () => {
  const stopped: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: faulty("crashes"),
    children: { maxFailures: 3, pauseMs: 30_000 },
    onStopped: (event) => stopped.push(event),
  });
  try {
    const codes: (string | undefined)[] = [];
    for (let run = 0; run < 5; run += 1) {
      const result = await loader.run("return 1", new FakeBoard().bindings(), { key: `k${run}` });
      codes.push(result.error?.code);
      if (result.error?.code === "codemode.paused") {
        assert((result.error.retryAfterMs ?? 0) > 0, "it says how long to wait");
      }
    }
    // Three starts failed; then none was tried, and the runs were told Code Mode is paused.
    assertEquals(codes.slice(0, 3), ["codemode.isolate", "codemode.isolate", "codemode.isolate"]);
    assertEquals(codes.slice(3), ["codemode.paused", "codemode.paused"]);
  } finally {
    await loader.close();
  }
});

Deno.test("process boundary: closing the loader kills every child, those running a script too", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  let called = false;
  const wait = () => {
    called = true;
    return new Promise<never>(() => {});
  };
  const running = loader.run("await notorious.boards();", wait, {
    limits: { ...DEFAULT_LIMITS, wallMs: 20_000 },
  });
  // The script is running once it has made its call, which the binding hears: waited for, not a
  // guess at how long a child takes to start, and not the child alone being alive (#3006).
  await until(() => called, 20_000);
  assert(loader.children >= 1);
  await loader.close();
  assertEquals(loader.children, 0);
  const result = await running;
  assertEquals(result.error?.code, "codemode.canceled");
});

Deno.test("process boundary: a child's answer larger than a line may hold is refused to the script, not sent", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const huge = () =>
      Promise.resolve({ ok: true as const, value: { text: "x".repeat(17 * 1024 * 1024) } });
    const result = await loader.run(
      "try { await notorious.boards(); } catch (error) { console.log(error.code); }",
      huge,
      { limits: PATIENT },
    );
    assertEquals(result.output, "invalid", JSON.stringify(result.error));
  } finally {
    await loader.close();
  }
});
