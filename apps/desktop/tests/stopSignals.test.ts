/**
 * @module
 * Tests for stopping cleanly on Ctrl+C: the first signal stops once and exits with 0, a second
 * exits at once, a stop that fails still exits, and a signal the platform refuses is skipped.
 */
import { assertEquals } from "@std/assert";
import {
  INTERRUPTED_EXIT,
  type SignalRuntime,
  STOP_SIGNALS,
  stopOnSignals,
} from "../stopSignals.ts";

/**
 * A runtime that records listeners and exits, and can send a signal.
 */
function fakeRuntime(refused: readonly Deno.Signal[] = []) {
  const handlers = new Map<Deno.Signal, () => void>();
  const exits: number[] = [];
  const runtime: SignalRuntime = {
    listen: (signal, handler) => {
      if (refused.includes(signal)) throw new TypeError(`${signal} is not supported`);
      handlers.set(signal, handler);
    },
    forget: (signal) => void handlers.delete(signal),
    exit: (code) => void exits.push(code),
  };
  const send = (signal: Deno.Signal) => handlers.get(signal)?.();
  return { runtime, handlers, exits, send };
}

/**
 * Lets queued promise callbacks run.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("stop signals: the first signal stops once, then exits with 0", async () => {
  const fake = fakeRuntime();
  let stops = 0;
  stopOnSignals(() => (stops++, Promise.resolve()), fake.runtime, ["SIGINT", "SIGBREAK"]);
  fake.send("SIGINT");
  await settle();
  assertEquals(stops, 1);
  assertEquals(fake.exits, [0]);
});

Deno.test("stop signals: a second signal while stopping exits at once", async () => {
  const fake = fakeRuntime();
  let finish = () => {};
  const stop = () => new Promise<void>((resolve) => (finish = resolve));
  stopOnSignals(stop, fake.runtime, ["SIGINT", "SIGBREAK"]);
  fake.send("SIGINT");
  fake.send("SIGBREAK");
  assertEquals(fake.exits, [INTERRUPTED_EXIT]);
  finish();
  await settle();
  assertEquals(fake.exits, [INTERRUPTED_EXIT, 0]);
});

Deno.test("stop signals: a stop that fails or throws still exits", async () => {
  const failing = fakeRuntime();
  stopOnSignals(() => Promise.reject(new Error("disk full")), failing.runtime, ["SIGINT"]);
  failing.send("SIGINT");
  await settle();
  assertEquals(failing.exits, [0]);
});

Deno.test("stop signals: a signal the platform refuses is skipped, the rest still stop", async () => {
  const fake = fakeRuntime(["SIGBREAK"]);
  const forget = stopOnSignals(() => Promise.resolve(), fake.runtime, ["SIGBREAK", "SIGINT"]);
  assertEquals([...fake.handlers.keys()], ["SIGINT"]);
  forget();
  assertEquals(fake.handlers.size, 0);
  fake.send("SIGINT");
  await settle();
  assertEquals(fake.exits, []);
});

Deno.test("stop signals: Windows listens for Ctrl+C and Ctrl+Break, elsewhere the usual three", () => {
  const expected = Deno.build.os === "windows"
    ? ["SIGINT", "SIGBREAK"]
    : ["SIGINT", "SIGTERM", "SIGHUP"];
  assertEquals([...STOP_SIGNALS], expected);
});
