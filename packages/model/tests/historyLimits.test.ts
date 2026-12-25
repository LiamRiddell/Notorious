/**
 * @module
 * A board's history is read inside the limits a replay frame carries (#837), as the board reads
 * the board itself (#810): a change stamped with a time whose milliseconds are past 2^53, or not
 * after the epoch, reads as a change with no time recorded (0), and a connector label past 500
 * characters reads cut at the limit on a whole character. Read as stored, one such change made
 * every replay frame at or after it, and the timeline page holding it, fail validation.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { check } from "@notorious/validation";
import { CONNECTOR_VIEW, parseReplayReply } from "@notorious/protocol";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { readChangeTime } from "../src/boardHistory.ts";
import { loroOf } from "../src/crdt.ts";
import {
  Board,
  BoardHistoryReader,
  type HistoryChange,
  type HistoryConnector,
  historySpans,
  MAX_TITLE,
} from "../module.ts";

const FACE = String.fromCodePoint(0x1f600);

/**
 * The largest number of whole seconds whose milliseconds are still a safe integer.
 */
const LAST_SAFE_SECOND = Math.floor(Number.MAX_SAFE_INTEGER / 1000);

function readAll(bytes: Uint8Array): HistoryChange[] {
  const reader = BoardHistoryReader.open(bytes);
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(100));
  reader.free();
  return changes;
}

/**
 * A board with a sticky, then one more change that moves it, committed with `timestamp` in
 * seconds as a device with a broken or hostile clock would record it.
 */
function stampedBoard(timestamp: number): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit();
  const raw = loroOf(board.document);
  const block = raw.getMap("blocks").get("a");
  assert(block instanceof LoroMap);
  block.set("x", 50);
  raw.commit({ timestamp });
  return board;
}

/**
 * A board with notes "a" and "b" joined by connector `id`, its stored label then set to `label`
 * past every check, as a hostile document would hold it.
 */
function labeledBoard(id: string, label: unknown): Board {
  const board = Board.create();
  for (const block of ["a", "b"]) {
    board.addBlock({ id: block, kind: "note", x: 0, y: 0, w: 100, h: 100 });
  }
  board.addConnector(id, "a", "b", "then");
  board.commit();
  const stored = loroOf(board.document).getMap("connectors").get(id);
  assert(stored instanceof LoroMap);
  stored.set("label", label);
  board.commit();
  return board;
}

/**
 * The connector `id` as the last change of a board's history left it.
 */
function lastConnector(board: Board, id: string): HistoryConnector {
  const changes = readAll(board.document.exportSnapshot());
  const found = changes.findLast((change) => change.connectors.has(id))?.connectors.get(id);
  assert(found !== undefined && found !== null, `connector ${id} is read`);
  return found;
}

/**
 * Whether a replay frame holding `connector` at time `time` reads back through the protocol.
 */
function frameReadsBack(time: number, connector: HistoryConnector & { id: string }): boolean {
  const parsed = parseReplayReply({
    type: "replay.frame",
    id: 1,
    session: "r1",
    seq: 1,
    index: 0,
    time,
    clamped: false,
    full: true,
    blocks: [],
    removed: [],
    connectors: [connector],
    disconnected: [],
  });
  return parsed.ok;
}

Deno.test("history limits: a recorded time reads in milliseconds", () => {
  assertEquals(readChangeTime(1_760_000_000), 1_760_000_000_000);
  assertEquals(readChangeTime(1), 1000);
  assertEquals(readChangeTime(0.0004), 0, "under half a millisecond rounds to none");
  assertEquals(readChangeTime(1.2345), 1235);
  assertEquals(readChangeTime(10n), 10_000, "a whole number given as a bigint");
});

Deno.test("history limits: a time at the safe-integer edge reads, one past it reads as none", () => {
  assertEquals(readChangeTime(LAST_SAFE_SECOND), LAST_SAFE_SECOND * 1000);
  assert(Number.isSafeInteger(readChangeTime(LAST_SAFE_SECOND)));
  assertEquals(readChangeTime(LAST_SAFE_SECOND + 1), 0);
  assertEquals(readChangeTime(1e16), 0);
  assertEquals(readChangeTime(BigInt(Number.MAX_SAFE_INTEGER) * 10n), 0);
});

Deno.test("history limits: hostile: no value reads as a time a frame refuses", () => {
  const values = [...NUMERIC_EDGES, ...VALUE_EDGES, "1760000000", -1n, 2n ** 80n];
  values.forEach((value, place) => {
    const time = readChangeTime(value);
    assert(Number.isSafeInteger(time) && time >= 0, `value ${place} reads as ${time}`);
  });
  for (const value of [0, -0, -1, Number.NaN, Infinity, -Infinity, Number.MAX_VALUE, "5", null]) {
    assertEquals(readChangeTime(value), 0, String(value));
  }
});

Deno.test("history limits: a change stamped past 2^53 ms reads as one with no time", () => {
  const board = stampedBoard(1e16);
  const changes = readAll(board.document.exportSnapshot());
  assertEquals(changes.length, 3);
  assertEquals(changes.at(-1)?.time, 0);
  assert(changes.slice(0, 2).every((change) => change.time > 0), "the others keep their time");
  // historySpans orders the same changes with the same times, so thinning reads them alike.
  const spans = historySpans(board.document);
  assertEquals(spans.order.map((span) => span.time), changes.map((change) => change.time));
  assertEquals(spans.startTime, 0);
  // The timeline and the frame for that change read back through the protocol.
  const timeline = parseReplayReply({
    type: "replay.timeline",
    id: 1,
    session: "r1",
    total: changes.length,
    entries: changes.map((change, index) => ({
      index,
      time: change.time,
      author: null,
      note: null,
      thread: null,
      blocks: change.blocks.size,
      counts: {
        blocks: { added: 0, changed: change.blocks.size, removed: 0 },
        connectors: { added: 0, changed: change.connectors.size, removed: 0 },
      },
    })),
  });
  assert(timeline.ok, timeline.ok ? "" : timeline.problem.message);
});

Deno.test("history limits: a connector label past 500 characters reads cut on a whole character", () => {
  // The cut falls between the two halves of the face, so the face goes whole.
  const label = "x".repeat(MAX_TITLE - 1) + FACE + "tail";
  const board = labeledBoard("c1", label);
  const read = lastConnector(board, "c1");
  assertEquals(read.label, "x".repeat(MAX_TITLE - 1));
  assert(read.label.isWellFormed());
  assert(frameReadsBack(Date.now(), { id: "c1", ...read }));
  // The live board reads the same label, and the read rewrote nothing.
  assertEquals(board.connector("c1")?.label, read.label);
  const stored = loroOf(board.document).getMap("connectors").get("c1");
  assert(stored instanceof LoroMap);
  assertEquals(stored.get("label"), label);
});

Deno.test("history limits: a label at the limit reads whole, and one that is not text as none", () => {
  const atLimit = "y".repeat(MAX_TITLE);
  assertEquals(lastConnector(labeledBoard("c1", atLimit), "c1").label, atLimit);
  for (const value of [42, true, ["a"], { text: "a" }]) {
    assertEquals(lastConnector(labeledBoard("c1", value), "c1").label, "", JSON.stringify(value));
  }
});

Deno.test("history limits: hostile: labels on connectors named for inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const read = lastConnector(labeledBoard(word, word.repeat(200)), word);
      assert(read.label.length <= MAX_TITLE, word);
      assert(check(CONNECTOR_VIEW, { id: word, ...read }).ok, word);
    }
  });
});

Deno.test("history limits: a 100,000 character label reads cut, as the board reads it", () => {
  const board = labeledBoard("c1", "<script>alert(1)</script>".repeat(4_000));
  const read = lastConnector(board, "c1");
  assertEquals(read.label.length, MAX_TITLE);
  assert(read.label.startsWith("<script>"), "markup is kept as text");
  assertEquals(board.connectors().get("c1")?.label, read.label);
});
