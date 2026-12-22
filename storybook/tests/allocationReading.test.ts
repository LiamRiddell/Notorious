/**
 * @module
 * Tests for the report-only allocation row (../scripts/allocationReading.ts, #1819): the bytes of
 * a sampling profile are summed whole, a value that is no profile is no reading, the row holds no
 * limit, and the profiler is stopped when the scenario throws.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import {
  allocatedBytes,
  ALLOCATION_ROW,
  allocationRow,
  isolatedAllocations,
  MOST_PROFILE_NODES,
  sampleAllocations,
  SAMPLING_INTERVAL_BYTES,
} from "../scripts/allocationReading.ts";
import type { ProtocolSession } from "../scripts/memoryProbe.ts";

const PROFILE = {
  head: {
    selfSize: 10,
    children: [{ selfSize: 20, children: [] }, { selfSize: 30, children: [{ selfSize: 40 }] }],
  },
};

Deno.test("allocatedBytes sums every node of the tree", () => {
  assertEquals(allocatedBytes(PROFILE), 100);
  assertEquals(allocatedBytes({ head: { selfSize: 0 } }), 0);
});

Deno.test("allocatedBytes reads a value that is no profile as no reading", () => {
  for (const value of [null, undefined, 4, "text", [], {}, { head: null }, { head: 3 }]) {
    assertEquals(allocatedBytes(value), null);
  }
  assertEquals(allocatedBytes({ head: { children: [null] } }), null);
});

Deno.test("allocatedBytes ignores sizes that are not positive finite numbers", () => {
  const head = {
    selfSize: 5,
    children: [{ selfSize: -9 }, { selfSize: Infinity }, { selfSize: "9" }, { selfSize: NaN }],
  };
  assertEquals(allocatedBytes({ head }), 5);
});

Deno.test("allocatedBytes survives a tree a hundred thousand deep and refuses one too large", () => {
  let chain: Record<string, unknown> = { selfSize: 1 };
  for (let depth = 0; depth < 100_000; depth++) chain = { selfSize: 1, children: [chain] };
  assertEquals(allocatedBytes({ head: chain }), 100_001);
  const wide = { selfSize: 1, children: Array.from({ length: MOST_PROFILE_NODES }, () => ({})) };
  assertEquals(allocatedBytes({ head: wide }), null);
});

Deno.test("allocatedBytes reads prototype names as ordinary absent fields", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(allocatedBytes({ head: { selfSize: 2, [word]: { selfSize: 99 } } }), 2);
  }
});

Deno.test("allocationRow divides by frames, is report only and holds no limit", () => {
  const row = allocationRow(10_000, 100, true);
  assertEquals(row?.["id"], ALLOCATION_ROW);
  assertEquals(row?.["bytesPerFrame"], 100);
  assertEquals(row?.["reportOnly"], true);
  assert(row !== null && !("limit" in row) && !("passes" in row));
  assertEquals(allocationRow(0, 10, true)?.["bytesPerFrame"], 0);
});

Deno.test("allocationRow is no row without a profile or a frame", () => {
  assertEquals(allocationRow(null, 10, true), null);
  assertEquals(allocationRow(10, 0, true), null);
  assertEquals(allocationRow(10, NaN, true), null);
  assertEquals(allocationRow(10, -3, true), null);
});

/**
 * A session that records its calls and answers a profile on stopping.
 */
function recordingSession(calls: string[], profile: unknown): ProtocolSession {
  return {
    send(method) {
      calls.push(method);
      return Promise.resolve(method === "HeapProfiler.stopSampling" ? { profile } : {});
    },
  };
}

Deno.test("sampleAllocations brackets the scenario and answers its result", async () => {
  const calls: string[] = [];
  const sampled = await sampleAllocations(recordingSession(calls, PROFILE), () => {
    calls.push("scenario");
    return Promise.resolve("done");
  });
  assertEquals(calls, ["HeapProfiler.startSampling", "scenario", "HeapProfiler.stopSampling"]);
  assertEquals(sampled, { bytes: 100, result: "done" });
});

Deno.test("sampleAllocations stops the profiler when the scenario throws", async () => {
  const calls: string[] = [];
  await assertRejects(() =>
    sampleAllocations(recordingSession(calls, PROFILE), () => Promise.reject(new TypeError("x")))
  );
  assertEquals(calls.at(-1), "HeapProfiler.stopSampling");
});

Deno.test("sampleAllocations refuses a protocol that answers no profile", async () => {
  const session: ProtocolSession = { send: () => Promise.resolve(null) };
  await assertRejects(() => sampleAllocations(session, () => Promise.resolve(1)));
});

Deno.test("allocatedBytes keeps walking past an undefined child, refusing the profile", () => {
  assertEquals(
    allocatedBytes({ head: { selfSize: 5, children: [undefined, { selfSize: 7 }] } }),
    null,
  );
  assertEquals(
    allocatedBytes({ head: { selfSize: 5, children: [{ selfSize: 7 }, { selfSize: 1 }] } }),
    13,
  );
});

Deno.test("allocationRow carries whether the profiled run would count", () => {
  assertEquals(allocationRow(10, 1, false)?.["counts"], false);
  assertEquals(allocationRow(10, 1, true)?.["counts"], true);
});

Deno.test("sampleAllocations asks for the interval and for objects freed by both collectors", async () => {
  const sent: { method: string; parameters: Record<string, unknown> | undefined }[] = [];
  const session: ProtocolSession = {
    send(method, parameters) {
      sent.push({ method, parameters });
      return Promise.resolve(method === "HeapProfiler.stopSampling" ? { profile: PROFILE } : {});
    },
  };
  await sampleAllocations(session, () => Promise.resolve(null));
  assertEquals(sent[0]?.method, "HeapProfiler.startSampling");
  assertEquals(sent[0]?.parameters, {
    samplingInterval: SAMPLING_INTERVAL_BYTES,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
});

Deno.test("sampleAllocations keeps the scenario's error when stopping fails too", async () => {
  const scenarioError = new TypeError("the scenario");
  const session: ProtocolSession = {
    send: (method) =>
      method === "HeapProfiler.stopSampling"
        ? Promise.reject(new RangeError("stop"))
        : Promise.resolve({}),
  };
  const thrown = await sampleAllocations(session, () => Promise.reject(scenarioError)).then(
    () => null,
    (error: unknown) => error,
  );
  assert(thrown instanceof InvalidOperationError);
  assertEquals(thrown.cause, scenarioError);
});

Deno.test("sampleAllocations throws the scenario's own error when only the scenario fails", async () => {
  const scenarioError = new TypeError("the scenario");
  const thrown = await sampleAllocations(
    recordingSession([], PROFILE),
    () => Promise.reject(scenarioError),
  )
    .then(() => null, (error: unknown) => error);
  assertEquals(thrown, scenarioError);
});

Deno.test("isolatedAllocations passes a row through", async () => {
  const row = allocationRow(100, 10, true);
  assertEquals(await isolatedAllocations(() => Promise.resolve(row)), row);
});

Deno.test("isolatedAllocations turns the failures it expects into a row with no bytes and a reason", async () => {
  const failures = [
    new InvalidOperationError({ message: "no profile" }),
    new NotFoundError({ message: "no story" }),
  ];
  for (const failure of failures) {
    const row = await isolatedAllocations(() => Promise.reject(failure));
    assertEquals(row["bytesPerFrame"], null);
    assertEquals(row["reportOnly"], true);
    assertEquals(row["skipped"], failure.message);
  }
  const none = await isolatedAllocations(() => Promise.resolve(null));
  assertEquals(none["bytesPerFrame"], null);
});

Deno.test("isolatedAllocations lets a wait that ran out be a reason and throws a bug on", async () => {
  class TimedOut extends Error {}
  const row = await isolatedAllocations(
    () => Promise.reject(new TimedOut("slow")),
    (error) => error instanceof TimedOut,
  );
  assertEquals(row["skipped"], "slow");
  await assertRejects(
    () => isolatedAllocations(() => Promise.reject(new TypeError("bug"))),
    TypeError,
  );
});
