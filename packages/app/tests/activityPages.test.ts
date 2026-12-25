/**
 * The Activity log read further back as the reader scrolls up (#1446): earlier pages are read
 * before the oldest entry held, one read at a time, up to ACTIVITY_HELD; the first entry ends the
 * reading; a refresh keeps the pages behind the latest, or lets them go across a hole; a failed
 * read waits for Try again rather than asking again and again; a stop drops a page still out.
 * Hostile: thread names that read as prototype properties.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Bridge, BridgeError } from "../src/bridge.ts";
import {
  ACTIVITY_HELD,
  ACTIVITY_READ,
  ActivityFeed,
  latestWithHeld,
  standingsWithHeld,
} from "../src/boardRecord.ts";
import type { LogEntry } from "../src/activityView.ts";
import { changedBlocks } from "./changedBlocks.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const VAULT = "01JB8Q0000000000000000VAULT";

/**
 * Entry `id` of the board's log, as the core sends it; every seventh is in a thread of its own.
 */
function entry(id: number) {
  return {
    id,
    board: BOARD,
    seq: id,
    at: 1_000 + id,
    author: { kind: "agent" as const, name: "Research agent" },
    thread: id % 7 === 0 ? `t${id}` : null,
    note: null,
    blocks: ["n1"],
    blockCount: 1,
    counts: changedBlocks(1),
  };
}

/**
 * Entry `id` as the log reads it.
 */
function held(id: number): LogEntry {
  const { seq: _seq, blockCount: _blockCount, ...rest } = entry(id);
  return rest;
}

/**
 * A board's log of `total` entries, ids 1 to `total`, answering `activity.list` a page at a
 * time as the core does: newest first, before an id when asked. While `failing` holds, a read of
 * an earlier page is refused. Every read's `before` is kept in `reads`.
 */
function pagedLog(total: number) {
  const reads: (number | null)[] = [];
  const log = { total, failing: false, reads };
  const list = (params: unknown) => {
    const before = Reflect.get(Object(params), "before");
    const limit = Number(Reflect.get(Object(params), "limit"));
    const from = typeof before === "number" ? before - 1 : log.total;
    log.reads.push(typeof before === "number" ? before : null);
    if (log.failing && typeof before === "number") throw new BridgeError("the vault is busy");
    const ids = Array.from({ length: Math.max(0, Math.min(limit, from)) }, (_, at) => from - at);
    return {
      entries: ids.map(entry),
      threads: [],
      states: ids.filter((id) => id % 7 === 0).map((id) => ({
        thread: `t${id}`,
        state: "open",
        stateAt: null,
      })),
    };
  };
  return { log, list };
}

/**
 * A feed of the board on a fake core whose log is `list`, started and read once.
 */
async function startedFeed(list: (params: unknown) => unknown) {
  const core = fakeCore({
    answer: (method, params) => Promise.resolve(method === "activity.list" ? list(params) : null),
    snapshot: () =>
      Promise.resolve({ name: "activity.snapshot", data: { vault: VAULT, entries: [] } }),
  });
  const bridge = new Bridge(core.bindings);
  const feed = new ActivityFeed(bridge, VAULT, BOARD);
  feed.start();
  await settle(20);
  return { bridge, feed };
}

Deno.test("activity pages: scrolled up, earlier pages are read before the oldest, up to the hold", async () => {
  const { log, list } = pagedLog(ACTIVITY_HELD + 1_200);
  const { bridge, feed } = await startedFeed(list);
  assertEquals(feed.state.entries.length, ACTIVITY_READ);
  assertEquals(feed.state.earlier, "more");
  // One read at a time: a second ask while the first is out does nothing.
  const reading = feed.readEarlier();
  assertEquals(feed.state.earlier, "reading");
  await feed.readEarlier();
  await reading;
  assertEquals(log.reads, [null, ACTIVITY_HELD + 1_200 - ACTIVITY_READ + 1]);
  assertEquals(feed.state.entries.length, 2 * ACTIVITY_READ);
  // Newest first and no entry twice, all the way to the hold.
  while (feed.state.earlier === "more") await feed.readEarlier();
  assertEquals(feed.state.earlier, "capped");
  assertEquals(feed.state.entries.length, ACTIVITY_HELD);
  const ids = feed.state.entries.map((one) => one.id);
  assertEquals(new Set(ids).size, ids.length);
  assert(ids.every((id, at) => at === 0 || id < (ids[at - 1] ?? 0)));
  const reads = log.reads.length;
  await feed.readEarlier();
  assertEquals(log.reads.length, reads, "nothing is read past the hold");
  // Threads met on the earlier pages keep their standing.
  assert(feed.state.threads.some((one) => one.thread === "t7000"));
  feed.stop();
  bridge.stop();
});

Deno.test("activity pages: the first entry ends the reading, and a refresh keeps the pages behind", async () => {
  const { log, list } = pagedLog(ACTIVITY_READ + 20);
  const { bridge, feed } = await startedFeed(list);
  await feed.readEarlier();
  assertEquals(feed.state.entries.length, ACTIVITY_READ + 20);
  assertEquals(feed.state.earlier, "none");
  // Three new changes arrive: the refresh reads the latest page and keeps what is behind it.
  log.total += 3;
  await feed.refresh();
  assertEquals(feed.state.entries.length, ACTIVITY_READ + 23);
  assertEquals(feed.state.entries[0]?.id, ACTIVITY_READ + 23);
  assertEquals(feed.state.entries.at(-1)?.id, 1);
  assertEquals(feed.state.earlier, "none");
  const reads = log.reads.length;
  await feed.readEarlier();
  assertEquals(log.reads.length, reads, "the first entry is held: nothing more to read");
  feed.stop();
  bridge.stop();
});

Deno.test("activity pages: a failed earlier read says so and waits for Try again", async () => {
  const { log, list } = pagedLog(3 * ACTIVITY_READ);
  const { bridge, feed } = await startedFeed(list);
  log.failing = true;
  await feed.readEarlier();
  assertEquals(feed.state.earlier, "failed");
  assertEquals(feed.state.problem, "the vault is busy");
  assertEquals(feed.state.entries.length, ACTIVITY_READ, "what was read stays");
  // A reader resting at the top does not ask again and again.
  const reads = log.reads.length;
  await feed.readEarlier();
  assertEquals(log.reads.length, reads);
  log.failing = false;
  await feed.readEarlier(true);
  assertEquals(feed.state.earlier, "more");
  assertEquals(feed.state.entries.length, 2 * ACTIVITY_READ);
  feed.stop();
  bridge.stop();
});

Deno.test("activity pages: a stop while a page is out drops it, and a start reads afresh", async () => {
  const { list } = pagedLog(3 * ACTIVITY_READ);
  const { bridge, feed } = await startedFeed(list);
  let heard = 0;
  feed.listen(() => heard++);
  const reading = feed.readEarlier();
  feed.stop();
  await reading;
  await settle(20);
  assertEquals(feed.state.entries.length, ACTIVITY_READ, "the late page is dropped");
  assertEquals(heard, 1, "only the reading line was drawn");
  await feed.readEarlier();
  assertEquals(feed.state.entries.length, ACTIVITY_READ, "a stopped feed reads nothing");
  feed.start();
  await settle(20);
  await feed.readEarlier();
  assertEquals(feed.state.entries.length, 2 * ACTIVITY_READ);
  feed.stop();
  bridge.stop();
});

Deno.test("latest with held: a hole lets the held go, a page overlapping them joins them", () => {
  const log = (ids: readonly number[]) => ids.map(held);
  const page = Array.from({ length: ACTIVITY_READ }, (_, at) => 2_000 - at);
  // The held entries end well before the full page: more came between than one page holds.
  const hole = latestWithHeld(log(page), log([10, 9, 8]));
  assertEquals(hole.kept, false);
  assertEquals(hole.entries.length, ACTIVITY_READ);
  // The page overlaps the held: the held older than the page follow it, none twice.
  const overlap = latestWithHeld(log([12, 11, 10]), log([11, 10, 9, 8]));
  assertEquals(overlap.entries.map((one) => one.id), [12, 11, 10, 9, 8]);
  assertEquals(overlap.kept, true);
  // A short page means no hole, whatever its ids; an empty page empties the log.
  const short = latestWithHeld(log([50, 49]), log([3, 2]));
  assertEquals(short.entries.map((one) => one.id), [50, 49, 3, 2]);
  assertEquals(latestWithHeld([], log([3, 2])), { entries: [], kept: false });
  // Never past the hold, whatever is held.
  const many = Array.from({ length: ACTIVITY_HELD + 50 }, (_, at) => ACTIVITY_HELD - at);
  const capped = latestWithHeld(log([ACTIVITY_HELD + 100]), log(many));
  assertEquals(capped.entries.length, ACTIVITY_HELD);
});

Deno.test("standings with held: the first list's word wins, prototype names stay names", async () => {
  await expectPrototypeUntouched(() => {
    const names = ["t1", ...PROTOTYPE_WORDS];
    const first = names.map((thread) => ({ thread, state: "accepted" as const, stateAt: 2 }));
    const second = [
      ...names.map((thread) => ({ thread, state: "open" as const, stateAt: null })),
      { thread: "t2", state: "discarded" as const, stateAt: 1 },
    ];
    const merged = standingsWithHeld(first, second);
    assertEquals(merged.length, names.length + 1);
    assert(merged.slice(0, names.length).every((one) => one.state === "accepted"));
    assertEquals(merged.at(-1)?.thread, "t2");
    assertEquals(standingsWithHeld([], []), []);
  });
});
