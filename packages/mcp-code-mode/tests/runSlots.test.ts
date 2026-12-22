/**
 * Fairness between keys (security review H4): one key holds at most its share of the app's runs,
 * a freed slot goes to the waiting key that holds the fewest, a key past its time is refused with
 * how long to wait, and the loader enforces all of it for every run. The review's attack, one key
 * opening four CPU-bound runs at once, is kept as a regression test.
 */
import { assert, assertEquals } from "@std/assert";
import {
  IsolateLoader,
  MAX_RUNS_PER_KEY,
  type RunResult,
  RunSlots,
  type SlotAnswer,
} from "../module.ts";
import { chargeOf } from "../src/loader.ts";
import { FakeBoard } from "./fakeBindings.ts";

/**
 * The slot of an answer that let its run in, failing the test otherwise.
 */
function slotOf(answer: SlotAnswer) {
  assert(answer.ok, answer.ok ? "" : answer.message);
  return answer.slot;
}

Deno.test("run slots: one key holds at most its share, running and waiting together", async () => {
  const slots = new RunSlots({ maxRuns: 4 });
  const held = [slotOf(await slots.acquire("a")), slotOf(await slots.acquire("a"))];
  assertEquals(held.length, MAX_RUNS_PER_KEY);
  const third = await slots.acquire("a");
  assertEquals(third.ok ? "" : third.code, "codemode.busy");
  assert(!third.ok && third.retryAfterMs > 0);
  // Another key is let in beside it.
  const other = slotOf(await slots.acquire("b"));
  // A release, even twice, frees exactly one of a's slots.
  held[0]?.release(0);
  held[0]?.release(0);
  slotOf(await slots.acquire("a"));
  assertEquals((await slots.acquire("a")).ok, false);
  other.release(0);
  slots.close();
});

Deno.test("run slots: a freed slot goes to the waiting key that holds the fewest", async () => {
  const slots = new RunSlots({ maxRuns: 2, perKey: 3, waitMs: 2_000 });
  const first = slotOf(await slots.acquire("a"));
  slotOf(await slots.acquire("a"));
  // a asks first for a third, then b asks: b holds none, so b is let in first.
  const order: string[] = [];
  const aWaits = slots.acquire("a").then((answer) => {
    order.push("a");
    return answer;
  });
  const bWaits = slots.acquire("b").then((answer) => {
    order.push("b");
    return answer;
  });
  first.release(0);
  slotOf(await bWaits);
  assertEquals(order, ["b"]);
  slots.close();
  assertEquals((await aWaits).ok, false);
});

Deno.test("run slots: a run that waits too long is refused as busy", async () => {
  const slots = new RunSlots({ maxRuns: 1, waitMs: 50 });
  const held = slotOf(await slots.acquire("a"));
  const started = performance.now();
  const refused = await slots.acquire("b");
  assertEquals(refused.ok ? "" : refused.code, "codemode.busy");
  assert(performance.now() - started >= 40);
  held.release(0);
  // The refused run's hold was given back, so b is let in now.
  slotOf(await slots.acquire("b")).release(0);
});

Deno.test("run slots: a key past its time is refused with how long to wait, then let in", async () => {
  let now = 1_000;
  const slots = new RunSlots({ cpuMs: 10_000, windowMs: 60_000, now: () => now });
  slotOf(await slots.acquire("a")).release(6_000);
  now += 10_000;
  slotOf(await slots.acquire("a")).release(5_000);
  const refused = await slots.acquire("a");
  assert(!refused.ok);
  if (refused.ok) return;
  assertEquals(refused.code, "codemode.rate-limited");
  // The first 6 s leaves the window at 61 s, which brings a under its time again.
  assertEquals(refused.retryAfterMs, 50_000);
  // Another key is not charged for a's time.
  slotOf(await slots.acquire("b")).release(0);
  now += 50_000;
  slotOf(await slots.acquire("a")).release(0);
});

Deno.test("run slots: hostile charges and keys are answered calmly", async () => {
  const slots = new RunSlots({ cpuMs: 100 });
  for (const spent of [Number.NaN, -5, 0, Number.POSITIVE_INFINITY]) {
    slotOf(await slots.acquire("__proto__")).release(spent);
  }
  // An endless charge counts as the whole window, so the key is refused, not broken.
  const refused = await slots.acquire("__proto__");
  assertEquals(refused.ok ? "" : refused.code, "codemode.rate-limited");
  slotOf(await slots.acquire("constructor")).release(0);
});

Deno.test("loader: poc H4: one key's four CPU-bound runs hold two slots, and another key still runs", async () => {
  const loader = new IsolateLoader({ spare: false, slots: { waitMs: 100 } });
  try {
    const spin = "for (;;) {}";
    const limits = { cpuMs: 300 };
    const attacker = Array.from(
      { length: 4 },
      () => loader.run(spin, new FakeBoard().bindings(), { key: "attacker", limits }),
    );
    const bystander = loader.run("return 2;", new FakeBoard().bindings(), { key: "bystander" });
    const codes = (await Promise.all(attacker)).map((result) => result.error?.code);
    assertEquals(codes.filter((code) => code === "codemode.cpu-time").length, 2, codes.join());
    assertEquals(codes.filter((code) => code === "codemode.busy").length, 2, codes.join());
    assertEquals((await bystander).returned, 2);
  } finally {
    await loader.close();
  }
});

Deno.test("loader: a key is charged its scripts' CPU time and refused past its share", async () => {
  const loader = new IsolateLoader({ spare: false, slots: { cpuMs: 400 } });
  try {
    const run = () =>
      loader.run("for (;;) {}", new FakeBoard().bindings(), { key: "a", limits: { cpuMs: 300 } });
    // The share is 400 ms of CPU and each script spends 300 ms: a key is charged at least what
    // its scripts spend, so it is refused after two at the most. The charge is the larger of the
    // CPU and a quarter of the time the script was held, and a loaded machine holds a script
    // longer, so the second may be refused already; it is never allowed a third (#3006).
    const codes: (string | undefined)[] = [];
    let refused = await run();
    while (refused.error?.code === "codemode.cpu-time" && codes.length < 3) {
      codes.push(refused.error?.code);
      refused = await run();
    }
    assert(codes.length >= 1 && codes.length <= 2, `${codes.length} scripts ran: ${codes.join()}`);
    assertEquals(refused.error?.code, "codemode.rate-limited");
    assert((refused.error?.retryAfterMs ?? 0) > 0);
  } finally {
    await loader.close();
  }
});

Deno.test("run slots: a run canceled while it waits leaves the queue, holds no place and is refused canceled", async () => {
  const slots = new RunSlots({ maxRuns: 1, perKey: 3, waitMs: 5_000 });
  const first = slotOf(await slots.acquire("a"));
  const controller = new AbortController();
  const waiting = slots.acquire("a", controller.signal);
  controller.abort();
  const answer = await waiting;
  assertEquals(answer.ok ? "" : answer.code, "codemode.canceled");
  // Its place is gone: a freed slot goes to the next run, and its hold no longer counts.
  first.release(0);
  const next = slotOf(await slots.acquire("a"));
  // A signal already aborted is refused at once, without a hold.
  const gone = new AbortController();
  gone.abort();
  const refused = await slots.acquire("a", gone.signal);
  assertEquals(refused.ok ? "" : refused.code, "codemode.canceled");
  // An abort after a slot was handed over changes nothing.
  next.release(0);
  const late = new AbortController();
  const held = await slots.acquire("b", late.signal);
  late.abort();
  assertEquals(held.ok, true);
  slots.close();
});

Deno.test("loader: a run canceled before or while it starts ends canceled and frees its slot", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const before = new AbortController();
    before.abort();
    const early = await loader.run("return 1;", new FakeBoard().bindings(), {
      key: "k",
      signal: before.signal,
    });
    assertEquals(early.error?.code, "codemode.canceled");
    // Canceled the instant the run is made, so the signal is aborted by the time the isolate is.
    const soon = new AbortController();
    const running = loader.run("await new Promise(() => {});", new FakeBoard().bindings(), {
      key: "k",
      signal: soon.signal,
    });
    soon.abort();
    const result = await running;
    assertEquals(result.error?.code, "codemode.canceled");
    assert(result.wallMs < 10_000, `${result.wallMs} ms`);
    assertEquals(loader.active, 0);
    assertEquals(
      (await loader.run("return 3;", new FakeBoard().bindings(), { key: "k" })).returned,
      3,
    );
  } finally {
    await loader.close();
  }
});

Deno.test("loader: a clean run is charged its CPU, and at least a quarter of the time it held its slot (F3)", () => {
  const clean = (cpuMs: number): RunResult => ({
    ok: true,
    output: "",
    omitted: 0,
    calls: 0,
    startMs: 0,
    cpuMs,
    wallMs: 0,
  });
  // A script that waits on slow commands: almost no CPU, a second held, so a quarter is charged.
  assertEquals(chargeOf(clean(10), 0, 1_000), 250);
  // A busy script is charged its CPU and its check, as before.
  assertEquals(chargeOf(clean(600), 40, 1_000), 640);
  // A run that did not end cleanly is charged the whole time it held its slot, and a refused one its check.
  assertEquals(chargeOf(null, 20, 1_000), 1_000);
  assertEquals(chargeOf(clean(-1), 20, 5), 20);
});

Deno.test("run slots: a key's share fills by exactly what the loader charges, on an injected clock and no real time (#3006)", async () => {
  const clean = (cpuMs: number): RunResult => ({
    ok: true,
    output: "",
    omitted: 0,
    calls: 0,
    startMs: 0,
    cpuMs,
    wallMs: 0,
  });
  // The loader releases each run's slot with `chargeOf(result, checkMs, heldMs)`. The share is
  // 400 ms of CPU in a window, and a script that hits its own 300 ms CPU limit spends 300.
  const share = async (heldMs: number): Promise<string[]> => {
    const now = 1_000;
    const slots = new RunSlots({ cpuMs: 400, windowMs: 60_000, now: () => now });
    const answers: string[] = [];
    for (let run = 0; run < 4; run += 1) {
      const answer = await slots.acquire("a");
      if (!answer.ok) {
        answers.push(answer.code);
        continue;
      }
      answers.push("ran");
      answer.slot.release(chargeOf(clean(300), 0, heldMs));
    }
    return answers;
  };
  // Held as long as it spent: 300 charged, so a second run fits (300 < 400), and 600 does not.
  assertEquals(await share(300), ["ran", "ran", "codemode.rate-limited", "codemode.rate-limited"]);
  // Held two seconds, as on a loaded machine: a quarter of it is 500, more than the CPU, so the
  // first run alone fills the share. The key is charged more when the machine is slow, never less.
  assertEquals(await share(2_000), [
    "ran",
    "codemode.rate-limited",
    "codemode.rate-limited",
    "codemode.rate-limited",
  ]);
  // Never a third run, whatever the hold: a run is charged at least its CPU.
  for (const held of [0, 1, 300, 1_000, 5_000, 60_000]) {
    const ran = (await share(held)).filter((answer) => answer === "ran").length;
    assert(ran >= 1 && ran <= 2, `${ran} runs when each was held ${held} ms`);
  }
  // The share is full at exactly its limit, not past it: 400 of 400 is refused.
  const now = 1_000;
  const slots = new RunSlots({ cpuMs: 400, windowMs: 60_000, now: () => now });
  slotOf(await slots.acquire("a")).release(399);
  slotOf(await slots.acquire("a")).release(1);
  const full = await slots.acquire("a");
  assertEquals(full.ok ? "" : full.code, "codemode.rate-limited");
});
