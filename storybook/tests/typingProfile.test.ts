/**
 * @module
 * Where the time of a keystroke goes (`typingProfile.ts`, #2835): a profile's time is placed by
 * function and package per key, a trace's time by thread and kind of event, and the main thread's
 * long tasks are opened up. Hostile: a profile that names no node, negative or non-finite time
 * deltas, a trace with events that are no objects, no duration or no thread name, and package
 * addresses that are prototype names never skew a reading or throw.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  longTasks,
  packageOf,
  presentationGaps,
  selfTimes,
  traceTimes,
} from "../scripts/typingProfile.ts";

Deno.test("typing profile: a script address belongs to its library, its workspace package or the page", () => {
  assertEquals(packageOf(""), "(browser)");
  assertEquals(
    packageOf("http://x/node_modules/.deno/react@19.2.0/node_modules/react/index.js"),
    "react",
  );
  assertEquals(packageOf("http://x/node_modules/@codemirror/view/dist/a.js"), "@codemirror/view");
  assertEquals(
    packageOf("file:///repo/packages/canvas/src/scene/boardScene.ts"),
    "@notorious/canvas",
  );
  assertEquals(packageOf("http://x/assets/module-Cn1.js"), "module-Cn1.js");
  for (const word of PROTOTYPE_WORDS) assert(typeof packageOf(word) === "string", word);
});

Deno.test("typing profile: own time is divided by the keys and the idle time is no work", () => {
  const profile = {
    nodes: [
      { id: 1, callFrame: { functionName: "(idle)", url: "", lineNumber: -1 } },
      {
        id: 2,
        callFrame: {
          functionName: "layout",
          url: "file:///repo/packages/canvas/src/a.ts",
          lineNumber: 4,
        },
      },
      { id: 3, callFrame: { functionName: "(program)", url: "", lineNumber: -1 } },
    ],
    samples: [1, 2, 2, 3, 2],
    timeDeltas: [80_000, 1_000, 3_000, 6_000, 1_500],
  };
  const times = selfTimes(profile, 2);
  assertEquals(times.functions[0], { name: "(program) (browser):-1", selfMs: 3 });
  assertEquals(times.functions[1], { name: "layout @notorious/canvas:4", selfMs: 2.75 });
  assertEquals(times.packages[0], { name: "(browser)", selfMs: 3 });
  assert(!times.functions.some((entry) => entry.name.startsWith("(idle)")));
});

Deno.test("typing profile: samples that name no node, or carry no usable time, are skipped", () => {
  const profile = {
    nodes: [{ id: 1, callFrame: { functionName: "run", url: "", lineNumber: 0 } }],
    samples: [9, 1, 1, 1, 1],
    timeDeltas: [1_000, -5, Number.NaN, Number.POSITIVE_INFINITY, 2_000],
  };
  const times = selfTimes(profile, 0);
  assertEquals(times.functions.length, 1);
  assert(Number.isFinite(times.functions[0]?.selfMs ?? Number.NaN));
});

Deno.test("typing profile: a trace's time is by thread and kind, busiest first, per key", () => {
  const events = [
    { name: "thread_name", ph: "M", pid: 1, tid: 2, args: { name: "CrRendererMain" } },
    { name: "thread_name", ph: "M", pid: 1, tid: 3, args: { name: "CrGpuMain" } },
    { name: "Layout", ph: "X", pid: 1, tid: 2, ts: 0, dur: 4_000 },
    { name: "Layout", ph: "X", pid: 1, tid: 2, ts: 9_000, dur: 2_000 },
    { name: "GPUTask", ph: "X", pid: 1, tid: 3, ts: 0, dur: 10_000 },
    { name: "Unnamed", ph: "X", pid: 9, tid: 9, ts: 0, dur: 1_000 },
  ];
  assertEquals(traceTimes(events, 2), [
    { name: "CrGpuMain GPUTask", ms: 5 },
    { name: "CrRendererMain Layout", ms: 3 },
    { name: "thread Unnamed", ms: 0.5 },
  ]);
});

Deno.test("typing profile: events that are no events never skew or throw a trace", () => {
  const events = [
    ...VALUE_EDGES,
    { name: "Layout", ph: "X", dur: "long" },
    { name: 5, ph: "X", dur: 1 },
    { name: "Layout", ph: "B" },
    { name: "thread_name", args: 4 },
  ];
  assertEquals(traceTimes(events, 1), []);
  assertEquals(longTasks(events), []);
});

Deno.test("typing profile: a main thread task over the limit lists what ran inside it, and a short one is left out", () => {
  const events = [
    { name: "thread_name", ph: "M", pid: 1, tid: 2, args: { name: "CrRendererMain" } },
    { name: "RunTask", ph: "X", pid: 1, tid: 2, ts: 0, dur: 30_000 },
    { name: "Commit", ph: "X", pid: 1, tid: 2, ts: 1_000, dur: 22_000 },
    {
      name: "FunctionCall",
      ph: "X",
      pid: 1,
      tid: 2,
      ts: 24_000,
      dur: 3_000,
      args: { data: { functionName: "draw", url: "http://x/a.js", lineNumber: 7 } },
    },
    { name: "RunTask", ph: "X", pid: 1, tid: 2, ts: 100_000, dur: 5_000 },
  ];
  const found = longTasks(events);
  assertEquals(found.length, 1);
  assertEquals(found[0]?.ms, 30);
  assertEquals(found[0]?.inside[0], { name: "Commit", ms: 22 });
  assertEquals(found[0]?.calls[0], { name: "draw a.js:7", ms: 3 });
});

Deno.test("typing profile: the display compositor's frame gaps are listed longest first, the idle ones and the usual ones left out", () => {
  const swaps = [0, 8_000, 16_000, 48_100, 56_100, 64_100, 164_100, 180_300].map((ts) => ({
    name: "Display::DrawAndSwap",
    ph: "X",
    ts,
    dur: 100,
  }));
  // 8 ms and 8 ms are the usual interval, 32.1 and 8 and 8 follow, 100 ms is a pause between keys,
  // and 16.2 is two intervals.
  assertEquals(presentationGaps(swaps), [32.1, 16.2]);
  assertEquals(presentationGaps([]), []);
  assertEquals(presentationGaps([swaps[0]]), []);
});

Deno.test("typing profile: frame gaps ignore events that are no swaps, no objects or have no time", () => {
  const events = [
    ...VALUE_EDGES,
    { name: "Display::DrawAndSwap", ph: "X", ts: "soon" },
    { name: "Display::DrawAndSwap", ph: "X", ts: Number.NaN },
    { name: "Other", ph: "X", ts: 1 },
  ];
  assertEquals(presentationGaps(events), []);
});
