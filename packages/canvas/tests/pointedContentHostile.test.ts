/**
 * @module
 * Hostile content for pointed blocks (#1670): a document that never answers leaves its block's
 * skeleton in place and the board's per-frame work short, and a document that arrives flooded (a
 * value of any size, as many values as there are blocks) is held without the frame ever reading
 * it, so the board holds its frame budget however large the content is.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, percentile, scaledLimit } from "#test-kit";
import type { ContentLoadRequest, LoadTimers } from "../src/contentLoads.ts";
import { type PointedBlock, PointedContent } from "../src/pointedContent.ts";

/**
 * Timers that never fire: the deadline is not under test here.
 */
const STILL: LoadTimers = { after: () => () => {} };

/**
 * The view every frame is drawn in, and the 200 pointed tables in it.
 */
const VIEW = { x: 0, y: 0, w: 10_000, h: 10_000 };
const TABLES: readonly PointedBlock[] = Array.from({ length: 200 }, (_value, index) => ({
  id: `t${index}`,
  x: (index % 20) * 400,
  y: Math.floor(index / 20) * 400,
  w: 320,
  h: 240,
  selected: false,
  editing: false,
  pinned: false,
}));

/**
 * The 95th percentile of the frames of the holder over `frames` frames, in milliseconds: a stall
 * of the machine in one frame does not decide it (#2961). The work a frame does is counted by the
 * loads the test asserts; the clock reading is held to a limit that grows with the machine's load.
 */
function longestFrame(content: PointedContent<unknown>, frames: number): number {
  const took: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    const started = performance.now();
    content.frame(VIEW, 1, frame, TABLES);
    took.push(performance.now() - started);
  }
  return percentile(took, 0.95);
}

/**
 * Lets settled promises run their handlers.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
}

Deno.test("pointed content: a document that never answers keeps the skeleton and a short frame", async () => {
  const asked: ContentLoadRequest[] = [];
  const content = new PointedContent<unknown>({
    timers: STILL,
    load: (request) => {
      asked.push(request);
      return new Promise<unknown>(() => {});
    },
  });
  const longest = longestFrame(content, 120);
  await settle();
  // Four loads in flight at most, however many blocks wait, and every block still shows a skeleton.
  assert(asked.length <= 4, `${asked.length} loads were started`);
  for (const table of TABLES) {
    const kind = content.state(table.id).kind;
    assert(kind === "loading" || kind === "skeleton", `${table.id} is ${kind}`);
  }
  assertFasterThan(longest, scaledLimit(16.7), `a frame took ${longest} ms`);
  content.dispose();
});

Deno.test("pointed content: a flooded document is held, never read by a frame, and the frame stays short", async () => {
  // Each document is a 5,000,000 character string; the holder only keeps it.
  const flood = "x".repeat(5_000_000);
  const content = new PointedContent<string>({ timers: STILL, load: () => Promise.resolve(flood) });
  const took: number[] = [];
  for (let frame = 0; frame < 200; frame++) {
    const started = performance.now();
    content.frame(VIEW, 1, frame, TABLES);
    took.push(performance.now() - started);
    await settle();
  }
  const longest = percentile(took, 0.95);
  const loaded = TABLES.filter((table) => content.state(table.id).kind === "loaded");
  assert(loaded.length > 0, "documents arrived");
  assertEquals(content.held(), loaded.length);
  assertFasterThan(longest, scaledLimit(16.7), `a frame took ${longest} ms`);
  content.dispose();
});

Deno.test("pointed content: a load that answers with nothing a block can draw still leaves a state", async () => {
  // A hostile document may be empty, a prototype name or an object with a throwing getter.
  const hostile: unknown[] = [null, undefined, "__proto__", {
    get rows(): never {
      throw new RangeError("a getter that throws");
    },
  }];
  for (const value of hostile) {
    const content = new PointedContent<unknown>({
      timers: STILL,
      load: () => Promise.resolve(value),
    });
    content.frame(VIEW, 1, 1, TABLES.slice(0, 2));
    await settle();
    assertEquals(content.state("t0").kind, "loaded");
    content.dispose();
  }
});
