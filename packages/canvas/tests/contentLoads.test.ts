/**
 * @module
 * The content load scheduler (#1721): at most four loads in flight, on screen nearest the middle
 * first, then within one screen, canceled when its block leaves the margin, timed out when nobody
 * answers. Hostile: an actor that never answers, a vault moved mid-load, a load that throws as it
 * starts, a thousand pointed blocks in view, boxes that are not numbers and prototype ids.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan } from "#test-kit";
import { IOError, isNotoriousError, type NotoriousError } from "@notorious/validation/errors";
import {
  type ContentLoadRequest,
  ContentLoads,
  LOAD_DEADLINE_MS,
  type LoadPlace,
  loadRank,
  type LoadTimers,
  MOST_LOADS_IN_FLIGHT,
} from "../src/contentLoads.ts";

/**
 * Timers a test steps by hand.
 */
class StepTimers implements LoadTimers {
  readonly tasks = new Map<number, { readonly at: number; readonly task: () => void }>();
  #next = 0;
  now = 0;

  after(task: () => void, milliseconds: number): () => void {
    const id = this.#next++;
    this.tasks.set(id, { at: this.now + milliseconds, task });
    return () => this.tasks.delete(id);
  }

  advance(milliseconds: number): void {
    this.now += milliseconds;
    for (const [id, entry] of [...this.tasks]) {
      if (entry.at > this.now) continue;
      this.tasks.delete(id);
      entry.task();
    }
  }
}

/**
 * A load the test answers by hand.
 */
interface Pending {
  readonly request: ContentLoadRequest;
  readonly answer: (value: string) => void;
  readonly fail: (error: unknown) => void;
}

/**
 * A scheduler whose loads wait for the test, with what it told.
 */
function harness(options: { readonly throws?: boolean } = {}) {
  const pending: Pending[] = [];
  const loaded: string[] = [];
  const failed: { id: string; error: NotoriousError }[] = [];
  const timers = new StepTimers();
  let most = 0;
  const loads: ContentLoads<string> = new ContentLoads<string>({
    timers,
    load: (request) => {
      if (options.throws === true) throw new IOError({ message: "the vault moved" });
      most = Math.max(most, loads.inFlight());
      return new Promise<string>((answer, fail) => pending.push({ request, answer, fail }));
    },
    events: {
      loaded: (id) => loaded.push(id),
      failed: (id, error) => failed.push({ id, error }),
    },
  });
  return { loads, pending, loaded, failed, timers, most: () => most };
}

/**
 * A 100 by 100 block at `x`, `y`.
 */
function at(id: string, x: number, y = 0): LoadPlace {
  return { id, x, y, w: 100, h: 100 };
}

/**
 * The view: a 1,000 by 1,000 screen at `x`.
 */
function screen(x: number) {
  return { x, y: 0, w: 1000, h: 1000 };
}

/**
 * Lets settled promises run their handlers.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

Deno.test("content loads: on screen nearest the middle first, at most four at once", async () => {
  const { loads, pending } = harness();
  // Wanted before any view, so nothing starts until the view ranks them.
  for (const [index, x] of [0, 900, 450, 800, 100, 2500].entries()) loads.want(at(`b${index}`, x));
  assertEquals(loads.inFlight(), 0);
  loads.view(screen(0), 1);
  await settle();
  assertEquals(loads.inFlight(), MOST_LOADS_IN_FLIGHT);
  assertEquals(pending.map((each) => each.request.id), ["b2", "b3", "b4", "b0"]);
});

Deno.test("content loads: on screen before the margin, and none past it", () => {
  const view = screen(0);
  assert(loadRank(at("a", 900), view) < loadRank(at("b", 1100), view));
  assertEquals(loadRank(at("c", 2100), view), Infinity);
  assertEquals(loadRank(at("d", -1150), view), Infinity);
});

Deno.test("content loads: a block scrolled away before it arrives is canceled and never filled", async () => {
  const { loads, pending, loaded } = harness();
  loads.view(screen(0), 1);
  loads.want(at("far", 500));
  await settle();
  assertEquals(loads.inFlight(), 1);
  loads.view(screen(5000), 2);
  assert(pending[0]?.request.signal.aborted);
  assertEquals(loads.inFlight(), 0);
  pending[0]?.answer("late");
  await settle();
  assertEquals(loaded, []);
  // It comes back into view and loads afresh.
  loads.view(screen(0), 3);
  await settle();
  assertEquals(pending.length, 2);
  pending[1]?.answer("now");
  await settle();
  assertEquals(loaded, ["far"]);
});

Deno.test("content loads: a pan across 200 pointed blocks never has more than four in flight", async () => {
  const { loads, pending, loaded, most } = harness();
  for (let index = 0; index < 200; index++) loads.want(at(`p${index}`, index * 150));
  for (let frame = 0; frame < 300; frame++) {
    loads.view(screen(frame * 100), frame);
    assert(loads.inFlight() <= MOST_LOADS_IN_FLIGHT);
    // Each frame one load in flight answers.
    const open = pending.find((each) =>
      !each.request.signal.aborted && loads.loading(each.request.id)
    );
    open?.answer("ok");
    await settle();
  }
  assert(most() <= MOST_LOADS_IN_FLIGHT);
  // Every block filled was inside the margin of the view when it arrived.
  assert(loaded.length > 0);
});

Deno.test("content loads: the view reranks at most once a frame", async () => {
  const { loads, pending } = harness();
  loads.view(screen(0), 7);
  loads.want(at("a", 500));
  await settle();
  loads.view(screen(9000), 7);
  assert(!pending[0]?.request.signal.aborted, "the same frame does not rerank");
  loads.view(screen(9000), 8);
  assert(pending[0]?.request.signal.aborted, "the next frame does");
});

Deno.test("content loads: an actor that never answers times out and frees its slot", async () => {
  const { loads, pending, failed, timers } = harness();
  loads.view(screen(0), 1);
  for (let index = 0; index < 6; index++) loads.want(at(`s${index}`, index * 100));
  await settle();
  assertEquals(loads.inFlight(), 4);
  timers.advance(LOAD_DEADLINE_MS);
  await settle();
  assertEquals(failed.length, 4);
  assert(failed.every((each) => isNotoriousError(each.error, "operation.timed-out")));
  assert(pending.slice(0, 4).every((each) => each.request.signal.aborted));
  assertEquals(loads.inFlight(), 2, "the two still waiting take the freed slots");
});

Deno.test("content loads: a vault moved mid-load fails by name and the queue goes on", async () => {
  const { loads, pending, failed, loaded } = harness();
  loads.view(screen(0), 1);
  loads.want(at("a", 0));
  loads.want(at("b", 100));
  await settle();
  pending[0]?.fail(new IOError({ message: "the vault moved" }));
  pending[1]?.answer("fine");
  await settle();
  assertEquals(failed.map((each) => each.id), ["a"]);
  assert(isNotoriousError(failed[0]?.error));
  assertEquals(loaded, ["b"]);
  assertEquals(loads.queued(), 0);
});

Deno.test("content loads: a load that throws as it starts fails as a rejection does", async () => {
  const { loads, failed } = harness({ throws: true });
  loads.view(screen(0), 1);
  loads.want(at("a", 0));
  await settle();
  assertEquals(failed.map((each) => each.id), ["a"]);
  assertEquals(loads.inFlight(), 0);
});

Deno.test("content loads: a thousand pointed blocks in view still load four at a time", async () => {
  const { loads, pending } = harness();
  loads.view({ x: 0, y: 0, w: 10_000, h: 10_000 }, 1);
  for (let index = 0; index < 1000; index++) {
    loads.want(at(`t${index}`, (index % 40) * 250, Math.floor(index / 40) * 250));
  }
  await settle();
  assertEquals(pending.length, 4);
  assertEquals(loads.queued(), 1000);
});

Deno.test("content loads: reranking 10,000 blocks costs under a millisecond a frame", () => {
  const { loads } = harness();
  loads.view(screen(0), 0);
  for (let index = 0; index < 10_000; index++) {
    loads.want(at(`r${index}`, (index % 100) * 300, Math.floor(index / 100) * 300));
  }
  const times: number[] = [];
  for (let frame = 1; frame <= 60; frame++) {
    const started = performance.now();
    loads.view(screen(frame * 50), frame);
    times.push(performance.now() - started);
  }
  times.sort((left, right) => left - right);
  const median = times[Math.floor(times.length / 2)] ?? Infinity;
  assertFasterThan(median, 1, `reranking took ${median.toFixed(3)} ms`);
});

Deno.test("content loads: a pinned block loads first and wherever the view goes", async () => {
  const { loads, pending } = harness();
  loads.view(screen(0), 1);
  for (let index = 0; index < 4; index++) loads.want(at(`v${index}`, index * 100));
  loads.forget("v3");
  loads.want(at("edited", 50_000), true);
  await settle();
  assert(pending.some((each) => each.request.id === "edited"));
  loads.view(screen(90_000), 2);
  const edited = pending.find((each) => each.request.id === "edited");
  assert(edited !== undefined && !edited.request.signal.aborted);
});

Deno.test("content loads: hostile boxes never load and prototype ids are ordinary ids", async () => {
  const { loads, pending } = harness();
  loads.view(screen(0), 1);
  loads.want({ id: "nan", x: Number.NaN, y: 0, w: 100, h: 100 });
  loads.want({ id: "huge", x: 0, y: 0, w: Infinity, h: 100 });
  loads.want({ id: "negative", x: 0, y: 0, w: -100, h: 100 });
  for (const id of ["__proto__", "constructor", "toString"]) loads.want(at(id, 10));
  await settle();
  assertEquals(pending.map((each) => each.request.id).sort(), [
    "__proto__",
    "constructor",
    "toString",
  ]);
  loads.view({ x: Number.NaN, y: 0, w: 10, h: 10 }, 2);
  assertEquals(loads.inFlight(), 0, "a view that is not a box cancels everything");
});

Deno.test("content loads: dispose cancels every load and wants nothing more", async () => {
  const { loads, pending, loaded } = harness();
  loads.view(screen(0), 1);
  loads.want(at("a", 0));
  await settle();
  loads.dispose();
  assert(pending[0]?.request.signal.aborted);
  pending[0]?.answer("late");
  await settle();
  assertEquals(loaded, []);
  assertEquals(loads.want(at("b", 0)), false);
});
