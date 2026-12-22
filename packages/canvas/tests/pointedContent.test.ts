/**
 * @module
 * Pointed blocks' content by level of detail (#1670): nothing loads below the close level unless a
 * block is selected, edited or pinned; content arrives into the block's state and is let go after
 * 60 seconds beyond two screens. Hostile: a flood of 200 pointed blocks zoomed out, a load that
 * fails at once, a block removed mid-load, boxes that are not numbers.
 */
import { assert, assertEquals } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import type { ContentLoadRequest, LoadTimers } from "../src/contentLoads.ts";
import { CLOSE_ZOOM } from "../src/levelOfDetail.ts";
import { type PointedBlock, PointedContent, RELEASE_AFTER_MS } from "../src/pointedContent.ts";

/**
 * Timers that never fire: the deadline is not under test here.
 */
const STILL: LoadTimers = { after: () => () => {} };

/**
 * A holder whose loads the test answers, on a clock the test sets.
 */
function harness(fails = false) {
  const pending: { request: ContentLoadRequest; answer: (value: string) => void }[] = [];
  let loadsAsked = 0;
  const clock = { now: 0 };
  const content = new PointedContent<string>({
    timers: STILL,
    now: () => clock.now,
    load: (request) => {
      loadsAsked += 1;
      if (fails) return Promise.reject(new IOError({ message: "the vault moved" }));
      return new Promise<string>((answer) => pending.push({ request, answer }));
    },
  });
  return { content, pending, clock, asked: () => loadsAsked };
}

/**
 * A pointed block at `x` doing nothing.
 */
function block(id: string, x: number, fields: Partial<PointedBlock> = {}): PointedBlock {
  return { id, x, y: 0, w: 200, h: 200, selected: false, editing: false, pinned: false, ...fields };
}

const VIEW = { x: 0, y: 0, w: 1000, h: 1000 };

/**
 * Lets settled promises run their handlers.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

Deno.test("pointed content: zoomed out past the close level, 200 tables load nothing", async () => {
  const { content, asked } = harness();
  const tables = Array.from({ length: 200 }, (_value, index) => block(`t${index}`, index * 10));
  for (let frame = 0; frame < 30; frame++) content.frame(VIEW, CLOSE_ZOOM * 0.5, frame, tables);
  await settle();
  assertEquals(asked(), 0);
  assertEquals(content.state("t0").kind, "skeleton");
});

Deno.test("pointed content: at the close level blocks load and arrive into their state", async () => {
  const { content, pending } = harness();
  const seen: string[] = [];
  content.subscribe("a", () => seen.push(content.state("a").kind));
  content.frame(VIEW, 1, 1, [block("a", 0)]);
  assertEquals(content.state("a").kind, "loading");
  await settle();
  pending[0]?.answer("rows");
  await settle();
  const state = content.state("a");
  assert(state.kind === "loaded" && state.value === "rows");
  assertEquals(seen, ["loading", "loaded"]);
});

Deno.test("pointed content: a selected or edited block loads below the close level", async () => {
  const { content, pending } = harness();
  content.frame(VIEW, 0.1, 1, [
    block("s", 0, { selected: true }),
    block("e", 300, { editing: true }),
  ]);
  await settle();
  assertEquals(pending.map((each) => each.request.id).sort(), ["e", "s"]);
});

Deno.test("pointed content: zooming out before a load starts forgets it", () => {
  const { content } = harness();
  const many = Array.from({ length: 10 }, (_value, index) => block(`m${index}`, index * 90));
  content.frame(VIEW, 1, 1, many);
  assertEquals(content.inFlight(), 4);
  content.frame(VIEW, 0.1, 2, many);
  assertEquals(content.inFlight(), 0);
  assertEquals(content.state("m9").kind, "skeleton");
});

Deno.test("pointed content: content is let go after 60 seconds beyond two screens", async () => {
  const { content, pending, clock } = harness();
  content.frame(VIEW, 1, 1, [block("a", 0)]);
  await settle();
  pending[0]?.answer("rows");
  await settle();
  const away = { ...VIEW, x: 10_000 };
  content.frame(away, 1, 2, [block("a", 0)]);
  clock.now = RELEASE_AFTER_MS - 1;
  content.frame(away, 1, 3, [block("a", 0)]);
  assertEquals(content.state("a").kind, "loaded", "kept until the minute is up");
  clock.now = RELEASE_AFTER_MS;
  content.frame(away, 1, 4, [block("a", 0)]);
  assertEquals(content.state("a").kind, "skeleton");
  assertEquals(content.held(), 0);
});

Deno.test("pointed content: coming back within two screens keeps the content", async () => {
  const { content, pending, clock } = harness();
  content.frame(VIEW, 1, 1, [block("a", 0)]);
  await settle();
  pending[0]?.answer("rows");
  await settle();
  content.frame({ ...VIEW, x: 10_000 }, 1, 2, [block("a", 0)]);
  clock.now = 30_000;
  content.frame({ ...VIEW, x: 1500 }, 1, 3, [block("a", 0)]);
  clock.now = 200_000;
  content.frame({ ...VIEW, x: 1500 }, 1, 4, [block("a", 0)]);
  assertEquals(content.state("a").kind, "loaded");
});

Deno.test("pointed content: a load that fails is shown, and asked again a frame later", async () => {
  const { content, asked } = harness(true);
  content.frame(VIEW, 1, 1, [block("a", 0)]);
  await settle();
  assertEquals(content.state("a").kind, "failed");
  content.frame(VIEW, 1, 2, [block("a", 0)]);
  assertEquals(asked(), 1, "no second ask in the frame after the failure");
  content.frame(VIEW, 1, 3, [block("a", 0)]);
  assertEquals(asked(), 2);
});

Deno.test("pointed content: a block removed mid-load is canceled and never filled", async () => {
  const { content, pending } = harness();
  content.frame(VIEW, 1, 1, [block("a", 0)]);
  await settle();
  content.frame(VIEW, 1, 2, []);
  assert(pending[0]?.request.signal.aborted);
  pending[0]?.answer("late");
  await settle();
  assertEquals(content.state("a").kind, "skeleton");
});

Deno.test("pointed content: boxes that are not numbers never load", async () => {
  const { content, asked } = harness();
  content.frame(VIEW, 1, 1, [{ ...block("n", 0), x: Number.NaN }, {
    ...block("i", 0),
    w: Infinity,
  }]);
  content.frame(VIEW, Number.NaN, 2, [block("z", 0)]);
  await settle();
  assertEquals(asked(), 0);
});

Deno.test("pointed content: content let go is released once, and a release that throws is reported", async () => {
  const released: string[] = [];
  const reported: unknown[] = [];
  const original = globalThis.reportError;
  globalThis.reportError = (error: unknown) => reported.push(error);
  try {
    const content = new PointedContent<string>({
      timers: STILL,
      load: (request) => Promise.resolve(`rows of ${request.id}`),
      release: (value) => {
        released.push(value);
        if (value === "rows of b") throw new IOError({ message: "the host would not close" });
      },
    });
    content.frame(VIEW, 1, 1, [block("a", 0), block("b", 300)]);
    await settle();
    content.frame(VIEW, 1, 2, []);
    content.frame(VIEW, 1, 3, []);
    content.dispose();
    assertEquals(released.sort(), ["rows of a", "rows of b"]);
    assertEquals(reported.length, 1);
  } finally {
    globalThis.reportError = original;
  }
});

Deno.test("pointed content: queued counts blocks wanted and not loaded, in flight included, down to none", async () => {
  const { content, pending } = harness();
  assertEquals(content.queued(), 0);
  const many = Array.from({ length: 10 }, (_value, index) => block(`q${index}`, index * 90));
  content.frame(VIEW, 1, 1, many);
  // Ten wanted, four of them in flight: the rest wait their turn.
  assertEquals(content.queued(), 10);
  assertEquals(content.inFlight(), 4);
  // Zoomed out, nothing is wanted any more.
  content.frame(VIEW, 0.1, 2, many);
  assertEquals(content.queued(), 0);
  // A block whose load answers is no longer queued.
  content.frame(VIEW, 1, 3, [block("a", 0)]);
  await settle();
  assertEquals(content.queued(), 1);
  pending.find((each) => each.request.id === "a")?.answer("rows");
  await settle();
  assertEquals(content.queued(), 0);
  assertEquals(content.state("a").kind, "loaded");
});
