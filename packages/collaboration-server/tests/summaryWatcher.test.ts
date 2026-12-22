/**
 * The summary watcher (summaryWatcher.ts): a burst of changes becomes one summary once the
 * board rests, an opening keeps the last edit time, closing drops what is pending, and a board
 * that cannot be read, or holds hostile blocks, never stops the worker.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import type { Block } from "@notorious/model";
import {
  MAX_TILES,
  SUMMARY_DELAY_MS,
  SUMMARY_MESSAGE,
  type SummaryMessage,
  type SummaryTimer,
  SummaryWatcher,
} from "@notorious/collaboration-server";

/**
 * A timer the test runs by hand: `run()` fires whatever is pending.
 */
function manualTimer() {
  let pending: { run: () => void; delayMs: number } | null = null;
  const timer: SummaryTimer = (run, delayMs) => {
    const entry = { run, delayMs };
    pending = entry;
    return () => {
      if (pending === entry) pending = null;
    };
  };
  return {
    timer,
    pending: () => pending,
    run: () => {
      const entry = pending;
      pending = null;
      entry?.run();
    },
  };
}

const block = (id: string, kind: Block["kind"], extra: Partial<Block> = {}): Block => ({
  id,
  kind,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: {},
  ...extra,
});

/**
 * A watcher over `blocks`, with the messages it sent and its hand-run timer.
 */
function watcherOf(blocks: () => Iterable<Block>) {
  const sent: SummaryMessage[] = [];
  const clock = manualTimer();
  const watcher = new SummaryWatcher({
    board: "B1",
    blocks,
    send: (message) => sent.push(message),
    timer: clock.timer,
  });
  return { watcher, sent, clock };
}

Deno.test("summary watcher: a thousand changes become one summary once the board rests", () => {
  const { watcher, sent, clock } = watcherOf(() => [block("a", "note"), block("b", "sticky")]);
  for (let index = 0; index < 1_000; index++) watcher.changed();
  assertEquals(sent, []);
  assertEquals(clock.pending()?.delayMs, SUMMARY_DELAY_MS);
  clock.run();
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.type, SUMMARY_MESSAGE);
  assertEquals(sent[0]?.board, "B1");
  assertEquals(sent[0]?.edited, true);
  assertEquals([sent[0]?.summary.blocks, sent[0]?.summary.notes], [2, 1]);
  assertEquals(sent[0]?.summary.editedAt, null, "the core stamps the time");
  assertEquals(clock.pending(), null);
});

Deno.test("summary watcher: an opening alone says the board was not edited", () => {
  const { watcher, sent, clock } = watcherOf(() => []);
  watcher.opened();
  clock.run();
  assertEquals(sent.map((message) => message.edited), [false]);
  watcher.changed();
  clock.run();
  watcher.opened();
  clock.run();
  assertEquals(sent.map((message) => message.edited), [false, true, false]);
});

Deno.test("summary watcher: closing drops a pending summary and ignores later changes", () => {
  const { watcher, sent, clock } = watcherOf(() => [block("a", "note")]);
  watcher.changed();
  watcher.close();
  assertEquals(clock.pending(), null);
  watcher.changed();
  watcher.opened();
  assertEquals(clock.pending(), null);
  assertEquals(sent, []);
  watcher.close();
});

Deno.test("summary watcher: a board that cannot be read is tried again on the next change", () => {
  let broken = true;
  const { watcher, sent, clock } = watcherOf(() => {
    if (broken) throw new TypeError("board gone");
    return [block("a", "note")];
  });
  watcher.changed();
  clock.run();
  assertEquals(sent, []);
  broken = false;
  watcher.opened();
  clock.run();
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.edited, true, "the earlier edit is not forgotten");
});

Deno.test("summary watcher: the host timer sends after the delay", async () => {
  const sent: SummaryMessage[] = [];
  const watcher = new SummaryWatcher({
    board: "B2",
    blocks: () => [],
    send: (message) => sent.push(message),
    delayMs: 5,
  });
  watcher.changed();
  await new Promise((done) => setTimeout(done, 30));
  assertEquals(sent.length, 1);
  watcher.changed();
  watcher.close();
  await new Promise((done) => setTimeout(done, 30));
  assertEquals(sent.length, 1);
});

Deno.test("summary watcher adversarial: prototype ids, a huge board, odd sizes", () => {
  const hostile = PROTOTYPE_WORDS.map((word, index) =>
    block(word, "frame", { x: index, w: Number.MAX_VALUE, h: Number.MIN_VALUE, title: word })
  );
  const many = Array.from({ length: 20_000 }, (_unused, index) => block(`n${index}`, "note"));
  const { watcher, sent, clock } = watcherOf(() => [...hostile, ...many]);
  watcher.changed();
  const started = performance.now();
  clock.run();
  assertFasterThan(performance.now() - started, 1_000, "a large board is summarized quickly");
  const summary = sent[0]?.summary;
  assertEquals(summary?.blocks, hostile.length + 20_000);
  assertEquals(summary?.notes, 20_000);
  assert((summary?.tiles.length ?? 0) <= MAX_TILES);
  for (const tile of summary?.tiles ?? []) {
    assert(["neutral", "amber", "blue"].includes(tile.tone));
    assert([tile.x, tile.y, tile.w, tile.h].every(Number.isFinite), JSON.stringify(tile));
  }
  assertEquals(Object.getOwnPropertyNames(Object.prototype).includes("blocks"), false);
});
