/**
 * Loaded content's own budget (#1667, ADR-0414 §3): a document is counted by what its worker says
 * it decoded, held while a block's view has a window of it open, and past 200 MB the one viewed
 * least recently unloads first, never one in view; a document nobody views unloads after five
 * minutes; a count that cannot be read changes nothing; and the issue's case: a 50,000-row dataset
 * nobody views unloads first, while what a board holds is counted on the boards' budget alone.
 */
import { assert, assertEquals } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CONTENT_BUDGET_BYTES, ContentResidency } from "../src/contentResidency.ts";
import { IDLE_UNLOAD_MS } from "../src/boardResidency.ts";
import { FakeClock } from "./fakeClock.ts";

const MB = 1024 * 1024;

/**
 * A residency on a fake clock over documents whose decoded bytes the test sets, recording each
 * unload.
 */
function setUp() {
  const clock = new FakeClock();
  const decoded = new Map<string, number>();
  const unloaded: string[] = [];
  const residency = new ContentResidency({
    clock,
    unload: (document) => {
      unloaded.push(document);
      decoded.delete(document);
      return Promise.resolve(true);
    },
    decoded: () => Promise.resolve([...decoded].map(([document, bytes]) => ({ document, bytes }))),
  });
  return { clock, decoded, unloaded, residency };
}

Deno.test("content residency: the budget is 200 MB and the idle wait five minutes", () => {
  assertEquals(CONTENT_BUDGET_BYTES, 200 * MB);
  assertEquals(IDLE_UNLOAD_MS, 300_000);
});

Deno.test("content residency: past the budget the document viewed least recently unloads first", async () => {
  const { clock, decoded, unloaded, residency } = setUp();
  for (const document of ["older", "newer", "inView"]) residency.opened(document);
  const releaseOlder = residency.view("older");
  clock.advance(1_000);
  const releaseNewer = residency.view("newer");
  clock.advance(1_000);
  residency.view("inView");
  releaseOlder();
  releaseNewer();
  decoded.set("older", 90 * MB).set("newer", 90 * MB).set("inView", 90 * MB);
  await residency.measure();
  await residency.settled();
  assertEquals(unloaded, ["older"], "the one viewed longest ago, and only until within budget");
  assert(residency.counted.bytes <= CONTENT_BUDGET_BYTES);
  // The one in view is never let go for the budget, however large it grows.
  decoded.set("inView", 400 * MB);
  await residency.measure();
  await residency.settled();
  assertEquals(unloaded, ["older", "newer"]);
});

Deno.test("content residency: a 50,000-row dataset nobody views unloads first", async () => {
  const { decoded, unloaded, residency } = setUp();
  residency.opened("flooded");
  residency.opened("dataset");
  residency.view("flooded");
  decoded.set("flooded", 30 * MB).set("dataset", 250 * MB);
  await residency.measure();
  await residency.settled();
  assertEquals(unloaded, ["dataset"]);
  assertEquals(residency.counted.documents, ["flooded"]);
});

Deno.test("content residency: a document nobody views unloads after five minutes", async () => {
  const { clock, unloaded, residency } = setUp();
  residency.opened("idle");
  const release = residency.view("viewed");
  residency.opened("viewed");
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assertEquals(unloaded, ["idle"]);
  release();
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assertEquals(unloaded, ["idle", "viewed"]);
});

Deno.test("content residency: a count that cannot be read is logged and changes nothing", async () => {
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  const unloaded: string[] = [];
  const residency = new ContentResidency({
    clock: new FakeClock(),
    unload: (document) => {
      unloaded.push(document);
      return Promise.resolve(true);
    },
    decoded: () => Promise.reject(new RangeError("the worker stopped")),
  });
  try {
    residency.opened("a");
    await residency.measure();
  } finally {
    unroute();
  }
  assertEquals(unloaded, []);
  assert(logged.some((line) => line.includes("the worker stopped")));
  // Hostile counts change nothing either: a negative or endless size counts as nothing.
  const { decoded, unloaded: none, residency: other } = setUp();
  other.opened("x");
  for (const bytes of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    decoded.set("x", bytes);
    await other.measure();
  }
  await other.settled();
  assertEquals(none, []);
  residency.close();
  other.close();
});

Deno.test("content residency: closing a window asks the pool to recycle, and a failed recycle is logged", async () => {
  let asked = 0;
  const logged: unknown[] = [];
  const stop = routeErrorLog((entry) => logged.push(entry));
  try {
    const residency = new ContentResidency({
      unload: () => Promise.resolve(true),
      decoded: () => Promise.resolve([]),
      recycle: () => {
        asked += 1;
        return asked === 1 ? Promise.resolve(0) : Promise.reject(new TypeError("worker gone"));
      },
    });
    residency.opened("d");
    residency.view("d")();
    await residency.recycle();
    assertEquals(asked, 2);
    assert(logged.length > 0, "the failed recycle is logged, not thrown");
  } finally {
    stop();
  }
});
