/**
 * @module
 * The stages of a keystroke (`stageProbe.ts`, #1668): each step between the moments a key passes is
 * summarized at the median and the 95th percentile over the keys that passed both its ends. Hostile:
 * stamps that are missing, not numbers, not finite, backwards or past ten seconds, a log that is no
 * list and entries that are no objects never skew a reading or throw.
 */
import { assertEquals } from "@std/assert";
import { VALUE_EDGES } from "#test-kit";
import { stageStatistics } from "../scripts/stageProbe.ts";

Deno.test("stage statistics: each step is the median and p95 over the keys that passed both its ends", () => {
  const keys = Array.from({ length: 20 }, (_value, at) => ({
    key: 100 * at,
    run: 100 * at + 1,
    patch: 100 * at + 1 + (at >= 18 ? 5 : 0.5),
    commit: 100 * at + 3,
    paint: 100 * at + 14 + (at >= 18 ? 6 : 0),
  }));
  const report = stageStatistics(keys);
  assertEquals(report["keyToRun"], { keys: 20, medianMs: 1, p95Ms: 1 });
  assertEquals(report["runToPatch"]?.medianMs, 0.5);
  assertEquals(report["runToPatch"]?.p95Ms, 5);
  assertEquals(report["keyToPaint"]?.keys, 20);
  assertEquals(report["keyToPaint"]?.medianMs, 14);
  assertEquals(report["keyToPaint"]?.p95Ms, 20);
});

Deno.test("stage statistics: a step no key passed is left out, and a partly stamped key counts where it can", () => {
  assertEquals(stageStatistics([]), {});
  assertEquals(stageStatistics([{ key: 1 }]), {});
  const report = stageStatistics([{ key: 1, paint: 17 }, { key: 2, run: 3, paint: 19 }]);
  assertEquals(Object.keys(report).sort(), ["keyToPaint", "keyToRun"]);
  assertEquals(report["keyToRun"]?.keys, 1);
  assertEquals(report["keyToPaint"]?.keys, 2);
});

Deno.test("stage statistics: stamps that are not times never skew a reading", () => {
  const bad = [
    { key: 5, paint: 1 },
    { key: 0, paint: 10_001 },
    { key: Number.NaN, paint: 5 },
    { key: 0, paint: Number.POSITIVE_INFINITY },
    { key: "0", paint: 5 },
    null,
    7,
    "key",
    [],
    { key: 0, paint: 16 },
  ];
  assertEquals(stageStatistics(bad)["keyToPaint"], { keys: 1, medianMs: 16, p95Ms: 16 });
  for (const value of VALUE_EDGES) assertEquals(stageStatistics(value), {});
  assertEquals(stageStatistics({ length: 3 }), {});
});
