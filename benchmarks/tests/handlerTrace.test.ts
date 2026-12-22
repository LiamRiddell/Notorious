/**
 * @module
 * The handler trace that names what runs in a stall (#1532): a message names itself by its type
 * and never by its contents, a handler of either kind of listener is timed and the trace puts
 * back what it replaced, and a stall is told the handlers that started inside it, longest first.
 * Hostile: prototype words, throwing getters, a huge label, a handler that throws.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  callbackLabel,
  describeRun,
  type HandlerRun,
  labelOf,
  placeOf,
  slowestRuns,
  stallsOf,
  traceHandlers,
} from "../handlerTrace.ts";
import { busy } from "../firstRender.ts";

Deno.test("handler trace: a message is named by its type and never by what it holds", () => {
  assertEquals(labelOf({ type: "vault.open", secret: "text from a vault" }), "vault.open");
  assertEquals(
    labelOf({
      type: "changes",
      update: new Uint8Array(3000),
      commits: [1, 2],
      text: "never named",
    }),
    "changes (3 KB, 2 commits)",
  );
  assertEquals(labelOf({ type: "locks", set: [], released: [1] }), "locks (0 set, 1 released)");
  assertEquals(labelOf({ method: "tools/call" }), "tools/call");
  assertEquals(labelOf({ a: 1, b: 2, c: 3, d: 4, e: 5 }), "{a,b,c,d}");
  assertEquals(labelOf(null), "object");
  assertEquals(labelOf([[[1], 1, { type: "changes" }]]), "batch of 1, changes");
  assertEquals(
    labelOf([[[1], 1, { type: "changes", commits: [] }]]),
    "batch of 1, changes (0 commits)",
  );
  assertEquals(labelOf([]), "list of 0");
  assertEquals(labelOf(7), "number");
  assertEquals(labelOf({ type: "x".repeat(500), kind: "ok" }), "ok");
  for (const word of PROTOTYPE_WORDS) assertEquals(typeof labelOf({ [word]: 1 }), "string");
  // A getter is never run to name a message.
  const throwing = {
    get type(): string {
      throw new RangeError("a getter that throws");
    },
  };
  assertEquals(labelOf(throwing), "{type}");
});

Deno.test("handler trace: a stall is told the handlers that started in it, longest first", () => {
  const runs: HandlerRun[] = [
    { label: "early", startMs: 10, durationMs: 90 },
    { label: "short", startMs: 105, durationMs: 2 },
    { label: "long", startMs: 106, durationMs: 80 },
    { label: "after", startMs: 300, durationMs: 50 },
  ];
  assertEquals(stallsOf(runs, 100, 200).map((run) => run.label), ["long", "short"]);
  assertEquals(stallsOf(runs, 100, 200, 1).map((run) => run.label), ["long"]);
  assertEquals(stallsOf(runs, 100, 200, -3), []);
  assertEquals(describeRun({ label: "long", startMs: 106, durationMs: 80 }), "long 80 ms");
  assertEquals(placeOf(undefined), "unknown");
  assertEquals(placeOf("Error\n    at f (file:///x/core/src/appCore.ts:12:3)"), "appCore.ts:12");
});

// Two ports carry one slow message each, one by the attribute and one by a listener.
Deno.test("handler trace: slow message handlers of both kinds are timed, and stopping puts everything back", async () => {
  // What the trace replaces is kept, to be sure it is put back.
  const before = [MessagePort.prototype.addEventListener, globalThis.setTimeout];
  const trace = traceHandlers();
  const { port1, port2 } = new MessageChannel();
  const heard: string[] = [];
  port1.onmessage = (event) => {
    heard.push("attribute");
    busy(12);
    assertEquals(event.data.type, "slow.attribute");
  };
  port2.postMessage({ type: "slow.attribute", secret: "never named" });
  await new Promise<void>((resolve) => setTimeout(resolve, 60));
  port1.onmessage = null;
  port1.addEventListener("message", () => {
    heard.push("listener");
    busy(12);
  });
  port2.postMessage({ type: "slow.listener" });
  await new Promise<void>((resolve) => setTimeout(resolve, 60));
  trace.stop();
  port1.close();
  port2.close();
  assertEquals(heard, ["attribute", "listener"]);
  const labels = trace.runs.map((run) => run.label);
  assert(labels.includes("port slow.attribute"), labels.join());
  assert(labels.includes("port slow.listener"), labels.join());
  assertFalse(labels.some((label) => label.includes("never named")));
  assertEquals(labels.filter((label) => label === "port slow.attribute").length, 1, "counted once");
  assert(trace.runs.every((run) => run.durationMs >= 1));
  assert(MessagePort.prototype.addEventListener === before[0]);
  assert(globalThis.setTimeout === before[1]);
});

Deno.test("handler trace: a timer callback is named by its call, when timers are asked for", async () => {
  const quiet = traceHandlers();
  await new Promise<void>((resolve) => setTimeout(resolve, 1));
  quiet.stop();
  assertEquals(quiet.runs, [], "timers are left alone by default");
  const trace = traceHandlers(true);
  await new Promise<void>((resolve) =>
    setTimeout(() => {
      busy(8);
      resolve();
    }, 1)
  );
  trace.stop();
  assert(
    trace.runs.some((run) => run.label.startsWith("setTimeout ") && run.label.includes("busy(8)")),
  );
});

Deno.test("handler trace: a callback is named by its name, else the start of its source on one line", () => {
  function named() {}
  assertEquals(callbackLabel(named), "named");
  assertEquals(
    callbackLabel(() => {
      busy(0);
    }).includes("busy(0)"),
    true,
  );
  assert(callbackLabel(() => "x".repeat(500)).length <= 60);
});

Deno.test("handler trace: the slowest runs are those over the limit, longest first, and no more than asked", () => {
  const runs: HandlerRun[] = [3, 40, 17, 16, 90, 15.9].map((durationMs, at) => ({
    label: `run ${at}`,
    startMs: at,
    durationMs,
  }));
  assertEquals(slowestRuns(runs, 16).map((run) => run.durationMs), [90, 40, 17, 16]);
  assertEquals(slowestRuns(runs, 16, 2).length, 2);
  assertEquals(slowestRuns(runs, 16, -1), []);
  assertEquals(slowestRuns([], 16), []);
});
