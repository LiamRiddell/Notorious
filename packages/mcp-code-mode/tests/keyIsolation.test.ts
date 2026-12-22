/**
 * @module
 * One key cannot stall or pause Code Mode for another (final pass 4 of the security review, J1 and
 * J2, ADR-0490): a call whose input is within its limit but whose JSON line is longer than the
 * input is no failure of the child; failures a script causes pause that key and no other; a child
 * silent past its CPU time with nothing outstanding is ended as wedged in seconds, not at the
 * wall time; and one key never holds every child.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LimitExceededError } from "@notorious/validation/errors";
import {
  type BindingAnswer,
  ChildSupervisor,
  DEFAULT_LIMITS,
  IsolateLoader,
  JSON_ESCAPE_FACTOR,
  KeyChildren,
  lineOf,
  LineReader,
  MAX_LINE_BYTES,
  MAX_RUN_LINE_CHARACTERS,
  readIsolateMessage,
  type RunStopped,
  WEDGE_GRACE_MS,
} from "../module.ts";
import { FakeBoard } from "./fakeBindings.ts";
import { faulty } from "./childFixtures.ts";
import { assertFasterThan } from "#test-kit";

const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: {} });

Deno.test("key isolation: a call near its input limit, written with every character escaped, is read", () => {
  const input = '"'.repeat(1_900_000);
  const line = JSON.stringify({
    type: "call",
    id: 0,
    name: "a.b",
    input: JSON.stringify({ a: input }),
  });
  assert(line.length > DEFAULT_LIMITS.inputCharacters + 4_096, "longer than the old line limit");
  assertEquals(readIsolateMessage(line, DEFAULT_LIMITS.inputCharacters)?.type, "call");
  // Control characters are written as six, and the reader's own limit holds that line too.
  const controls = JSON.stringify({
    type: "call",
    id: 1,
    name: "a.b",
    input: "\u0001".repeat(DEFAULT_LIMITS.inputCharacters),
  });
  assertEquals(readIsolateMessage(controls, DEFAULT_LIMITS.inputCharacters)?.type, "call");
  assert(controls.length <= MAX_LINE_BYTES);
  assertEquals(JSON_ESCAPE_FACTOR, 6);
});

Deno.test("key isolation: an input past its limit, or a line past the escaped limit, is refused", () => {
  const over = JSON.stringify({
    type: "call",
    id: 0,
    name: "a.b",
    input: "x".repeat(DEFAULT_LIMITS.inputCharacters + 1),
  });
  assertEquals(readIsolateMessage(over, DEFAULT_LIMITS.inputCharacters), null);
  assertEquals(
    readIsolateMessage("x".repeat(MAX_LINE_BYTES + 1), DEFAULT_LIMITS.inputCharacters),
    null,
  );
});

Deno.test("key isolation: the poisoned call of the review ends the run well, five times, and pauses nobody", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const poison = `try { await notorious.a.b({ a: '"'.repeat(1.9e6) }); } catch (e) {} return 1;`;
    for (let run = 0; run < 5; run += 1) {
      const result = await loader.run(poison, ANSWERING, { key: "attacker" });
      assertEquals(result.ok, true, JSON.stringify(result.error));
    }
    const victim = await loader.run("return 2", new FakeBoard().bindings(), { key: "victim" });
    assertEquals(victim.returned, 2, JSON.stringify(victim.error));
  } finally {
    await loader.close();
  }
});

Deno.test("key isolation: a key whose script fails its child is paused alone, and another key still runs", async () => {
  const stopped: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: faulty("exits"),
    children: { maxFailures: 3, pauseMs: 30_000 },
    onStopped: (event) => stopped.push(event),
  });
  try {
    const codes: (string | undefined)[] = [];
    for (let run = 0; run < 5; run += 1) {
      const result = await loader.run("return 1", new FakeBoard().bindings(), { key: "attacker" });
      codes.push(result.error?.code);
    }
    assertEquals(codes, [
      "codemode.isolate",
      "codemode.isolate",
      "codemode.isolate",
      "codemode.paused",
      "codemode.paused",
    ]);
    // The victim's run starts a child and gets it: it is not told Code Mode is paused.
    const victim = await loader.run("return 1", new FakeBoard().bindings(), { key: "victim" });
    assertEquals(victim.error?.code, "codemode.isolate", "it ran, and this stand-in always exits");
    assertEquals(stopped.filter((event) => event.reason === "paused").length, 1);
  } finally {
    await loader.close();
  }
});

Deno.test("key isolation: a wedged child is ended in seconds, answered as past its CPU time, and counted against its key", async () => {
  const stopped: RunStopped[] = [];
  const loader = new IsolateLoader({
    spare: false,
    command: faulty("wedges"),
    onStopped: (event) => stopped.push(event),
  });
  try {
    const result = await loader.run("return 1", new FakeBoard().bindings(), {
      key: "hog",
      limits: { ...DEFAULT_LIMITS, cpuMs: 300, wallMs: 120_000 },
    });
    assertEquals(result.error?.code, "codemode.cpu-time", JSON.stringify(result.error));
    const ran = result.wallMs - result.startMs;
    assert(
      ran < 300 + WEDGE_GRACE_MS + 4_000,
      `ended after ${Math.round(ran)} ms, not at its wall time`,
    );
    assertEquals(stopped.map((event) => event.reason), ["wedged"]);
    assertEquals(loader.children, 0);
  } finally {
    await loader.close();
  }
});

Deno.test("key isolation: a child waiting on a command is not wedged, however long it waits", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const slow = () =>
      new Promise<BindingAnswer>((resolve) =>
        setTimeout(() => resolve({ ok: true, value: {} }), 3_500)
      );
    const result = await loader.run("await notorious.boards(); return 7;", slow, {
      key: "patient",
      limits: { ...DEFAULT_LIMITS, cpuMs: 300 },
    });
    assertEquals(result.returned, 7, JSON.stringify(result.error));
  } finally {
    await loader.close();
  }
});

Deno.test("key isolation: one key never holds every child, so another key's run goes ahead", async () => {
  const loader = new IsolateLoader({
    spares: 1,
    children: { maxChildren: 2, waitMs: 500 },
    slots: { maxRuns: 4, perKey: 2 },
  });
  try {
    const never = () => new Promise<never>(() => {});
    const limits = { ...DEFAULT_LIMITS, wallMs: 4_000 };
    const first = loader.run("await notorious.boards();", never, { key: "hog", limits });
    await new Promise((resolve) => setTimeout(resolve, 700));
    const second = loader.run("await notorious.boards();", never, { key: "hog", limits });
    const other = await loader.run("return 5", new FakeBoard().bindings(), { key: "other" });
    assertEquals(other.returned, 5, JSON.stringify(other.error));
    // The hog's second run waited for its own key's child and was refused busy.
    assertEquals((await second).error?.code, "codemode.busy");
    assertEquals((await first).error?.code, "codemode.wall-time");
  } finally {
    await loader.close();
  }
});

Deno.test("child supervisor: a key's failures pause that key alone, the app's pause everyone", () => {
  // A clock the test moves, and a record of each pause as it begins.
  let at = 1_000;
  const told: string[] = [];
  const supervisor = new ChildSupervisor({
    maxFailures: 2,
    pauseMs: 10_000,
    now: () => at,
    onPause: (scope) => told.push(scope),
  });
  // Two failures of key a pause a, and only a.
  supervisor.failed("a");
  supervisor.failed("a");
  assertEquals(supervisor.keyPausedForMs("a"), 10_000);
  assertEquals(supervisor.keyPausedForMs("b"), 0);
  assertEquals(supervisor.mayStart, true);
  assertEquals(
    assertThrows(() => supervisor.assertNotPaused("a"), LimitExceededError).code,
    "codemode.paused",
  );
  supervisor.assertNotPaused("b");
  supervisor.assertNotPaused();
  // Two failures no key caused pause the starting for everyone.
  supervisor.failed();
  supervisor.failed();
  assertEquals(supervisor.mayStart, false);
  assertThrows(() => supervisor.assertNotPaused("b"), LimitExceededError);
  at += 10_001;
  supervisor.assertNotPaused("a");
  supervisor.assertNotPaused("b");
  assertEquals(told, ["key", "app"]);
});

Deno.test("child supervisor: keys that failed long ago are forgotten, so a flood of keys costs no memory", () => {
  let at = 1_000;
  const supervisor = new ChildSupervisor({ maxFailures: 5, windowMs: 1_000, now: () => at });
  for (let key = 0; key < 10_000; key += 1) {
    supervisor.failed(`key${key}`);
    at += 2_000;
  }
  assertEquals(supervisor.keyPausedForMs("key0"), 0);
});

Deno.test("key children: a key holds its share, waits for its own, is refused busy past the wait, and others never wait", async () => {
  const gate = new KeyChildren(1, 150);
  await gate.acquire("a");
  await gate.acquire("b");
  assertEquals(gate.holds("a"), 1);
  const waiting = gate.acquire("a");
  gate.release("a");
  await waiting;
  assertEquals(gate.holds("a"), 1, "the waiter took the child the first gave back");
  let refused: unknown = null;
  try {
    await gate.acquire("a");
  } catch (error) {
    refused = error;
  }
  assert(refused instanceof LimitExceededError);
  assertEquals(refused.code, "codemode.busy");
  gate.release("a");
  gate.release("a");
  assertEquals(gate.holds("a"), 0);
  // Releasing more than was taken never holds a negative count.
  gate.release("never");
  assertEquals(gate.holds("never"), 0);
});

Deno.test("process lines: a line of many small chunks is joined once and read whole", () => {
  const reader = new LineReader(MAX_LINE_BYTES);
  const piece = new Uint8Array(64 * 1024).fill(0x61);
  const started = performance.now();
  for (let chunk = 0; chunk < 256; chunk += 1) assertEquals(reader.push(piece), []);
  const lines = reader.push(lineOf(""));
  assertEquals(lines.length, 1);
  assertEquals(lines[0]?.length, 256 * 64 * 1024);
  assertFasterThan(
    performance.now() - started,
    5_000,
    "a 16 MB line costs a join, not a copy a chunk",
  );
});

Deno.test("key isolation: a run that sends the core more than a run may in all is ended, and its key alone is charged", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    // Each call is 1.9 million quotation marks: cheap for the script, 8 million characters of line.
    // Twenty of them pass the total of 64 million characters many times over.
    const flood = `const big = '"'.repeat(1.9e6);
      for (let call = 0; call < 20; call += 1) await notorious.a.b({ a: big });
      return 1;`;
    const result = await loader.run(flood, ANSWERING, {
      key: "flooder",
      limits: { ...DEFAULT_LIMITS, wallMs: 60_000, cpuMs: 20_000 },
    });
    assertEquals(result.error?.code, "codemode.rate-limited", JSON.stringify(result.error));
    assert(result.calls <= 10, `${result.calls} calls reached the bindings`);
    // Another key is not told anything: its run goes ahead.
    const other = await loader.run("return 3", new FakeBoard().bindings(), { key: "other" });
    assertEquals(other.returned, 3, JSON.stringify(other.error));
  } finally {
    await loader.close();
  }
});

Deno.test("key isolation: ordinary runs send the core kilobytes, far under the total", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const result = await loader.run(
      "let n = 0; for (let i = 0; i < 100; i += 1) { await notorious.a.b({ i }); n += 1; } return n;",
      ANSWERING,
      { key: "ordinary" },
    );
    assertEquals(result.returned, 100, JSON.stringify(result.error));
    assert(MAX_RUN_LINE_CHARACTERS >= 8 * 8_000_000);
  } finally {
    await loader.close();
  }
});
