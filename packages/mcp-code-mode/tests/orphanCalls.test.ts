/**
 * A call a script does not await never outlives its run (security review M3, proof of concept 5):
 * the loader ends a run after the binding calls it was sent, in order, so the run's result comes
 * after the last call's end and the commit that follows sees every call. A run that ends another
 * way (its wall time, a cancel) does not wait for a slow call.
 */
import { assertEquals } from "@std/assert";
import { type BindingAnswer, IsolateLoader } from "../module.ts";
import { until } from "./childFixtures.ts";
import { assertFasterThan } from "#test-kit";

/**
 * Bindings that note when each call starts and ends, a call taking `delayMs`.
 */
function recording(events: string[], delayMs: number) {
  return async (name: string): Promise<BindingAnswer> => {
    events.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    events.push(`end ${name}`);
    return { ok: true, value: null };
  };
}

Deno.test("orphan calls: the run's result comes after every call it made, awaited or not", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const events: string[] = [];
    const script = `notorious.board("x").one(); notorious.board("x").two(); return 1;`;
    const result = await loader.run(script, recording(events, 100), { key: "k" });
    events.push("result");
    assertEquals(result.ok, true, JSON.stringify(result));
    assertEquals(result.returned, 1);
    assertEquals(events, [
      "start board.one",
      "end board.one",
      "start board.two",
      "end board.two",
      "result",
    ]);
    assertEquals(result.calls, 2);
  } finally {
    await loader.close();
  }
});

Deno.test("orphan calls: a script that throws, or ends past its calls, still waits for what it sent", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const events: string[] = [];
    const result = await loader.run(
      `notorious.board("x").one(); throw new Error("stop");`,
      recording(events, 100),
      { key: "k" },
    );
    events.push("result");
    assertEquals(result.ok, false);
    assertEquals(events, ["start board.one", "end board.one", "result"]);
  } finally {
    await loader.close();
  }
});

Deno.test("orphan calls: a cancel does not wait for a slow call", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const events: string[] = [];
    const stop = new AbortController();
    const running = loader.run(
      `notorious.board("x").slow(); return 1;`,
      recording(events, 3_000),
      { key: "k", signal: stop.signal },
    );
    // The slow call is under way once the binding has heard it: waited for, not a guess at how
    // long a child takes to start, which on a loaded machine is longer than the cancel's bound.
    await until(() => events.includes("start board.slow"), 20_000);
    stop.abort();
    const started = performance.now();
    const result = await running;
    assertEquals(result.error?.code, "codemode.canceled");
    assertFasterThan(performance.now() - started, 1_500, "the time limit");
  } finally {
    await loader.close();
  }
});
