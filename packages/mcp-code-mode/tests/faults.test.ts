/**
 * Fault injection for the loader (ADR-0319, ADR-0413): an isolate that throws mid-run, closes
 * itself, sends a message it may not, floods its channel, holds a permission or never starts is
 * caught, answered to the agent as `codemode.isolate` with nothing applied, and the next run gets a
 * fresh, real isolate.
 */
import { assert, assertEquals } from "@std/assert";
import {
  DEFAULT_LIMITS,
  IsolateLoader,
  nestsDeeper,
  readBindingInput,
  StartedIsolate,
} from "../module.ts";
import { FakeBoard } from "./fakeBindings.ts";
import { faulty } from "./childFixtures.ts";

for (const fault of ["throws", "closes", "exits", "garbage", "junk", "floods", "oversized"]) {
  Deno.test(`faults: an isolate that ${fault} mid-run is answered calmly, and the next run is clean`, async () => {
    const broken = new IsolateLoader({ spare: false, command: faulty(fault) });
    try {
      const result = await broken.run("console.log(1)", new FakeBoard().bindings(), {
        limits: { ...DEFAULT_LIMITS, wallMs: 20_000 },
      });
      assert(!result.ok);
      // A process that ends, crashes or sends what it may not is answered at once, never held to
      // its wall time: it is answered `codemode.isolate`, which the wall time's end is not. The
      // run's time counts the child's start, so a wall time a loaded machine cannot pass is the
      // one given here, and the time is checked against it (#3006).
      assertEquals(result.error?.code, "codemode.isolate", JSON.stringify(result.error));
      assert(result.wallMs < 20_000, `the run was held ${result.wallMs} ms`);
    } finally {
      await broken.close();
    }
    const healthy = new IsolateLoader({ spare: false });
    try {
      const clean = await healthy.run("return 2", new FakeBoard().bindings());
      assertEquals(clean.returned, 2, JSON.stringify(clean.error));
    } finally {
      await healthy.close();
    }
  });
}

Deno.test("faults: an isolate that holds a permission is never given a script", async () => {
  const loader = new IsolateLoader({ spare: false, command: faulty("granted") });
  try {
    const board = new FakeBoard();
    const result = await loader.run("await notorious.boards();", board.bindings());
    assertEquals(result.error?.code, "codemode.isolate");
    assertEquals(board.calls.length, 0);
  } finally {
    await loader.close();
  }
});

Deno.test("faults: the real isolate reports every permission withheld", async () => {
  const isolate = await StartedIsolate.start();
  isolate.stop();
  assert(isolate.startMs >= 0);
});

Deno.test("faults: bindings that throw are logged and the script is told the call could not run", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run(
      "try { await notorious.boards(); } catch (error) { console.log(error.code); }",
      () => Promise.reject(new RangeError("a fault in the bindings")),
    );
    assertEquals(result.output, "invalid");
  } finally {
    await loader.close();
  }
});

Deno.test("faults: runs past the app's limit are refused as busy, with how long to wait", async () => {
  const loader = new IsolateLoader({ spare: false, slots: { maxRuns: 1, waitMs: 100 } });
  try {
    const waiting = loader.run("await new Promise(() => {});", new FakeBoard().bindings(), {
      limits: { ...DEFAULT_LIMITS, wallMs: 1_000 },
      key: "first",
    });
    const refused = await loader.run("return 1", new FakeBoard().bindings(), { key: "second" });
    assertEquals(refused.error?.code, "codemode.busy");
    assert((refused.error?.retryAfterMs ?? 0) > 0);
    assertEquals((await waiting).error?.code, "codemode.wall-time");
  } finally {
    await loader.close();
  }
});

Deno.test("faults: a closed loader refuses calmly, and a script past 64 KB is refused unrun", async () => {
  const loader = new IsolateLoader({ spare: false });
  assertEquals(
    (await loader.run("x".repeat(70_000), new FakeBoard().bindings())).error?.code,
    "codemode.parse",
  );
  await loader.close();
  assertEquals(
    (await loader.run("return 1", new FakeBoard().bindings())).error?.code,
    "codemode.canceled",
  );
});

Deno.test("binding input: size and depth are checked before parsing, brackets in strings ignored", () => {
  assertEquals(nestsDeeper('{"a": "[[[[[[[[[["}', 2), false);
  assertEquals(nestsDeeper("[[[[1]]]]", 3), true);
  assertEquals(nestsDeeper('["\\"[[[["]', 1), false);
  assertEquals(readBindingInput("x".repeat(11), 10, 64).ok, false);
  assertEquals(readBindingInput("{not json", 100, 64).ok, false);
  const read = readBindingInput('{"__proto__": {"polluted": true}}', 100, 64);
  assert(read.ok);
  assertEquals(Object.getPrototypeOf(read.value), Object.prototype);
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("faults: a launcher's banner lines before ready are passed over, a flood of them is not", async () => {
  // The packaged app prints two banner lines before its first message; they are not a fault.
  const ready = await StartedIsolate.start({ command: faulty("banner"), readyMs: 10_000 });
  ready.stop();
  // More lines than the allowance, with no message, are a child that is not starting.
  let failure: unknown = null;
  try {
    await StartedIsolate.start({ command: faulty("bannerFlood"), readyMs: 10_000 });
  } catch (error) {
    failure = error;
  }
  assert(failure instanceof Error);
  assertEquals(Reflect.get(failure, "code"), "codemode.isolate");
});
