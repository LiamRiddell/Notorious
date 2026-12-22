/**
 * @module
 * The core's log of connector events (#531, ADR-0201): numbering, the bound on what it keeps,
 * its listeners (a follower that throws or leaves mid-stream, a flood of followers), and the
 * reading of a board worker's report. Hostile: a report for another board, a report with text
 * smuggled in, prototype words as board and connector ids.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { CONNECTIONS_MESSAGE, connectionsMessage } from "@notorious/collaboration-server";
import { type ConnectionsBatch, MAX_CONNECTION_EVENTS } from "@notorious/protocol";
import {
  ConnectionFeed,
  MAX_FEED_LISTENERS,
  readConnectionsMessage,
} from "../src/connectionFeed.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

/**
 * A batch on `board` at change `seq` telling `ids` added.
 */
function batch(seq: number, ids: readonly string[], omitted = 0, board = BOARD): ConnectionsBatch {
  return {
    board,
    seq,
    events: ids.map((connector) => ({ kind: "added" as const, connector })),
    omitted,
  };
}

Deno.test("feed: events are numbered across the core and read oldest first", () => {
  const feed = new ConnectionFeed();
  feed.add(batch(1, ["a", "b"]));
  feed.add(batch(2, ["c"], 0, OTHER));
  feed.add(batch(3, ["d"]));
  const read = feed.read(BOARD);
  assertEquals(read.events.map((event) => [event.number, event.connector]), [[1, "a"], [2, "b"], [
    4,
    "d",
  ]]);
  assertEquals([read.seq, read.last], [3, 4]);
  assertEquals(feed.read(OTHER).events.map((event) => event.number), [3]);
  assertEquals(feed.seq(BOARD), 3);
});

Deno.test("feed: events a large batch only counted take numbers, so a reader sees the gap", () => {
  const feed = new ConnectionFeed();
  feed.add(batch(1, ["a", "b"], 9_998));
  feed.add(batch(2, ["c"]));
  assertEquals(feed.read(BOARD).events.map((event) => event.number), [1, 2, 10_001]);
});

Deno.test("feed: keeps only the newest events a board is allowed", () => {
  const feed = new ConnectionFeed(5);
  for (let at = 0; at < 20; at++) feed.add(batch(at, [`c${at}`]));
  assertEquals(feed.read(BOARD).events.map((event) => event.connector), [
    "c15",
    "c16",
    "c17",
    "c18",
    "c19",
  ]);
  // A limit that is no count keeps the usual number.
  for (const kept of [0, -1, Number.NaN, 1.5, Number.POSITIVE_INFINITY]) {
    const usual = new ConnectionFeed(kept);
    for (let at = 0; at < 300; at++) usual.add(batch(at, [`c${at}`]));
    assertEquals(usual.read(BOARD).events.length, 200, String(kept));
  }
});

Deno.test("feed: an empty board reads empty, and forgetting lets a board's events go", () => {
  const feed = new ConnectionFeed();
  assertEquals(feed.read(BOARD), { board: BOARD, seq: 0, last: 0, events: [] });
  feed.add(batch(1, ["a"]));
  assertEquals(feed.boards, 1);
  feed.forget(BOARD);
  assertEquals(feed.boards, 0);
  assertEquals(feed.read(BOARD).events, []);
  feed.forget("never-held");
});

Deno.test("feed: listeners hear their board's batches, and not after they stop", () => {
  const feed = new ConnectionFeed();
  const heard: number[] = [];
  const stop = feed.listen(BOARD, (each) => heard.push(each.seq));
  assert(stop !== null);
  feed.add(batch(1, ["a"]));
  feed.add(batch(2, ["b"], 0, OTHER));
  stop();
  feed.add(batch(3, ["c"]));
  stop();
  assertEquals(heard, [1]);
});

Deno.test("feed: a follower that throws, or leaves while it is told, never stops the others", () => {
  const feed = new ConnectionFeed();
  const heard: string[] = [];
  const stops: (() => void)[] = [];
  const add = (name: string, act: () => void = () => {}) => {
    const stop = feed.listen(BOARD, () => {
      heard.push(name);
      act();
    });
    assert(stop !== null);
    stops.push(stop);
  };
  add("first", () => {
    throw new Error("broken follower");
  });
  add("second", () => stops[2]?.());
  add("third");
  feed.add(batch(1, ["a"]));
  // The third was copied before the second left, so it is still told once; then it is gone.
  assertEquals(heard, ["first", "second", "third"]);
  feed.add(batch(2, ["b"]));
  assertEquals(heard.slice(3), ["first", "second"]);
});

Deno.test("feed: a board's followers are bounded", () => {
  const feed = new ConnectionFeed();
  const stops: (() => void)[] = [];
  for (let at = 0; at < MAX_FEED_LISTENERS; at++) {
    const stop = feed.listen(BOARD, () => {});
    assert(stop !== null);
    stops.push(stop);
  }
  assertEquals(feed.listen(BOARD, () => {}), null);
  // Another board is not held back, and a follower leaving makes room.
  assert(feed.listen(OTHER, () => {}) !== null);
  stops[0]?.();
  assert(feed.listen(BOARD, () => {}) !== null);
});

Deno.test("feed: hostile: boards and connectors named like inherited properties are plain keys", async () => {
  const feed = new ConnectionFeed();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      feed.add({ board: word, seq: 1, events: [{ kind: "added", connector: word }], omitted: 0 });
      assertEquals(feed.read(word).events.length, 1, word);
      feed.listen(word, () => {})?.();
      feed.forget(word);
    }
    assertEquals(feed.read("toString").events, []);
  });
});

Deno.test("report: a worker's message for its own board is read, with nothing else kept", () => {
  const sent = connectionsMessage(batch(4, ["a"], 2));
  assertEquals(sent.type, CONNECTIONS_MESSAGE);
  assertEquals(readConnectionsMessage(sent, BOARD), batch(4, ["a"], 2));
});

Deno.test("report: hostile: a message for another board, or with anything extra, is refused", () => {
  const sent = connectionsMessage(batch(4, ["a"]));
  assertEquals(readConnectionsMessage(sent, OTHER), null);
  assertEquals(readConnectionsMessage({ ...sent, extra: "text" }, BOARD), null);
  assertEquals(readConnectionsMessage({ ...sent, type: "board.activity" }, BOARD), null);
  assertEquals(
    readConnectionsMessage(
      { ...sent, events: [{ kind: "added", connector: "a", message: "x" }] },
      BOARD,
    ),
    null,
  );
  assertEquals(
    readConnectionsMessage(
      { ...sent, events: Array.from({ length: MAX_CONNECTION_EVENTS + 1 }, () => sent.events[0]) },
      BOARD,
    ),
    null,
  );
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS]) {
    assertEquals(readConnectionsMessage(value, BOARD), null);
  }
});
