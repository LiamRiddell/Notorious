import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  seededRandom,
  writerTagText,
} from "@notorious/model";
import {
  type BlockView,
  type ConnectorView,
  parseReplayReply,
  type Playhead,
} from "@notorious/protocol";
import { type FrameContent, FULL_FRAME_BLOCKS, ReplayIndex, ReplaySession } from "../module.ts";
import { randomHistory, viewOf } from "./replayFixture.ts";

const BOARD = "01JB8Q00000000000000000BEN";

function indexOf(bytes: Uint8Array): ReplayIndex {
  const reader = BoardHistoryReader.open(bytes);
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return index;
}

/**
 * What a client draws: the frames applied in order, as the page applies patches, each read through
 * the protocol's schema first, as it is on its way to the page.
 */
class Screen {
  blocks = new Map<string, BlockView>();
  connectors = new Map<string, ConnectorView>();
  seq = 0;

  apply(frame: FrameContent): void {
    assertEquals(frame.seq, this.seq + 1, "frames arrive in order");
    const sent = parseReplayReply({ type: "replay.frame", id: 1, session: "r1", ...frame });
    assert(sent.ok, sent.ok ? "" : sent.problem.message);
    this.seq = frame.seq;
    if (frame.full) {
      this.blocks.clear();
      this.connectors.clear();
    }
    for (const id of frame.removed) this.blocks.delete(id);
    for (const id of frame.disconnected) this.connectors.delete(id);
    for (const block of frame.blocks) this.blocks.set(block.id, block);
    for (const connector of frame.connectors) this.connectors.set(connector.id, connector);
  }

  view(): { blocks: BlockView[]; connectors: ConnectorView[] } {
    const byId = (left: { id: string }, right: { id: string }) => left.id < right.id ? -1 : 1;
    return {
      blocks: [...this.blocks.values()].sort(byId),
      connectors: [...this.connectors.values()].sort(byId),
    };
  }
}

Deno.test("replay: every point, reached in any order, draws the board as it was", () => {
  const history = randomHistory(300);
  const index = indexOf(history.bytes);
  assertEquals(index.length, history.states.length);
  const session = new ReplaySession(BOARD, index);
  const screen = new Screen();
  const random = seededRandom(3);
  // Forwards one change at a time, backwards one at a time, then random jumps.
  const points = [
    ...history.states.map((_, i) => i),
    ...history.states.map((_, i) => history.states.length - 1 - i),
    ...Array.from({ length: 300 }, () => Math.floor(random() * history.states.length)),
  ];
  for (const point of points) {
    const frame = session.seek({ index: point });
    assertEquals(frame.index, point);
    screen.apply(frame);
    assertEquals(screen.view(), viewOf(present(history.states[point], "state")), `point ${point}`);
  }
});

Deno.test("replay: before the board existed is empty, after now is the last change", () => {
  const history = randomHistory(40);
  const session = new ReplaySession(BOARD, indexOf(history.bytes));
  const last = history.states.length - 1;
  const cases: [Playhead, number, boolean][] = [
    [{ index: -1 }, -1, false],
    [{ index: -5 }, -1, true],
    [{ index: -Number.MAX_SAFE_INTEGER }, -1, true],
    [{ index: last + 1 }, last, true],
    [{ index: Number.MAX_SAFE_INTEGER }, last, true],
    [{ time: 0 }, -1, true],
    [{ time: -1e15 }, -1, true],
    [{ time: Date.now() + 86_400_000 }, last, true],
  ];
  for (const [at, expected, clamped] of cases) {
    const frame = session.seek(at);
    assertEquals([frame.index, frame.clamped], [expected, clamped], JSON.stringify(at));
    if (expected === -1) {
      const screen = new Screen();
      screen.apply({ ...frame, seq: 1, full: true });
      assertEquals(screen.blocks.size, 0);
    }
  }
});

Deno.test("replay: a time finds the latest change made at or before it", () => {
  const history = randomHistory(20);
  const index = indexOf(history.bytes);
  const session = new ReplaySession(BOARD, index);
  const time = index.timeOf(10);
  const frame = session.seek({ time });
  assert(frame.index >= 10, "every change in the same second counts");
  assertEquals(index.timeOf(frame.index), time);
  assertEquals(frame.clamped, false);
});

Deno.test("replay: a change counts as made by a time its rounded second could have been", () => {
  const index = new ReplayIndex();
  const change = (time: number) => ({
    peer: "1",
    counter: time,
    length: 1,
    time,
    message: null,
    blocks: new Map(),
    texts: new Map(),
    connectors: new Map(),
  });
  index.add(change(10_000));
  index.add(change(13_000));
  // A change recorded at 13 s was made from 12.5 s on.
  assertEquals(index.resolve({ time: 12_499 }).index, 0);
  assertEquals(index.resolve({ time: 12_500 }).index, 1);
  assertEquals(index.resolve({ time: 13_200 }), { index: 1, clamped: true });
  assertEquals(index.resolve({ time: 9_400 }), { index: -1, clamped: true });
  assertEquals(index.resolve({ time: 9_600 }), { index: 0, clamped: false });
});

Deno.test("replay: the timeline pages and filters by writer", () => {
  const history = randomHistory(60);
  const index = indexOf(history.bytes);
  const all = index.entries(0, 1_000, null);
  assertEquals(all.length, index.length);
  assertEquals(all[0]?.author, null, "the board's creation has no author");
  assertEquals(all[1]?.note, "step 0");
  assertEquals(index.entries(10, 5, null).map((entry) => entry.index), [10, 11, 12, 13, 14]);
  const agents = index.entries(0, 1_000, { kind: "agent", name: null });
  assert(agents.length > 0 && agents.every((entry) => entry.author?.name === "Bot"));
  assertEquals(index.entries(0, 1_000, { kind: "person", name: "Bot" }), []);
  assertEquals(index.entries(0, 1_000, { kind: null, name: "__proto__" }), []);
  assertEquals(index.entries(10_000, 10, null), []);
});

Deno.test("replay: compare names what was added, removed, moved and changed", () => {
  // Compare random pairs of points against the board as it really was at each.
  const history = randomHistory(200);
  const index = indexOf(history.bytes);
  const session = new ReplaySession(BOARD, index);
  const random = seededRandom(9);
  for (let round = 0; round < 50; round++) {
    const from = Math.floor(random() * index.length) - 1;
    const to = Math.floor(random() * index.length);
    const before = from < 0 ? new Map() : present(history.states[from], "state").blocks;
    const after = present(history.states[to], "state").blocks;
    const result = session.compare({ index: from }, { index: to });
    const expectAdded = [...after.keys()].filter((id) => !before.has(id)).sort();
    const expectRemoved = [...before.keys()].filter((id) => !after.has(id)).sort();
    const expectMoved = [...after.keys()].filter((id) => {
      const old = before.get(id);
      const now = after.get(id);
      return old !== undefined && now !== undefined && (old.x !== now.x || old.y !== now.y);
    }).sort();
    assertEquals(result.added, expectAdded);
    assertEquals(result.removed, expectRemoved);
    assertEquals(result.moved, expectMoved);
    for (const id of result.changed) {
      const old = before.get(id);
      const now = after.get(id);
      assert(old !== undefined && now !== undefined);
      const { x: _a, y: _b, parent: _c, ...oldRest } = old;
      const { x: _d, y: _e, parent: _f, ...newRest } = now;
      const stored = index.fieldsAt(id, from)?.parent !== index.fieldsAt(id, to)?.parent;
      assert(stored || JSON.stringify(oldRest) !== JSON.stringify(newRest), `${id} changed`);
    }
    assertEquals(session.compare({ index: to }, { index: from }).added, expectRemoved);
  }
});

Deno.test("replay: a jump over most of a large board sends the whole board", () => {
  const index = new ReplayIndex();
  const id = { peer: "1", length: 1 };
  index.add({
    ...id,
    counter: 0,
    time: 1,
    message: null,
    blocks: new Map(),
    texts: new Map(),
    connectors: new Map(),
  });
  // One change adds more blocks than a frame sends one by one.
  const blocks = new Map(
    Array.from({ length: FULL_FRAME_BLOCKS + 1 }, (_, i) => [`n${i}`, {
      id: `n${i}`,
      kind: "note" as const,
      x: i,
      y: 0,
      w: 1,
      h: 1,
      title: "",
      parent: null,
      collapsed: false,
      style: {},
      z: "",
      locked: false,
      lockedBy: null,
    }]),
  );
  index.add({
    ...id,
    counter: 1,
    time: 2,
    message: null,
    blocks,
    texts: new Map(),
    connectors: new Map(),
  });
  const session = new ReplaySession(BOARD, index);
  assertEquals(session.seek({ index: 0 }).full, true, "the first frame is whole");
  const jump = session.seek({ index: 1 });
  assertEquals(jump.full, true);
  assertEquals(jump.blocks.length, FULL_FRAME_BLOCKS + 1);
  const back = session.seek({ index: 0 });
  assertEquals([back.full, back.blocks.length], [true, 0]);
});

Deno.test("replay: with writers apart and merged, patches agree with whole frames", () => {
  const first = randomHistory(80, 1);
  const second = randomHistory(80, 2);
  // Two boards with their own histories merged into one: the history interleaves them.
  first.board.document.import(second.board.document.exportSince(null));
  const index = indexOf(first.board.document.exportSnapshot());
  const walker = new ReplaySession(BOARD, index);
  const screen = new Screen();
  const random = seededRandom(5);
  for (let round = 0; round < 200; round++) {
    const point = Math.floor(random() * (index.length + 1)) - 1;
    screen.apply(walker.seek({ index: point }));
    const fresh = new Screen();
    fresh.apply(new ReplaySession(BOARD, index).seek({ index: point }));
    assertEquals(screen.view(), fresh.view(), `point ${point}`);
  }
  const end = new Screen();
  end.apply(new ReplaySession(BOARD, index).seek({ index: index.length - 1 }));
  assertEquals(
    end.view(),
    viewOf({
      blocks: first.board.blocks(),
      connectors: first.board.connectors(),
    }),
  );
});

Deno.test("replay: a client that joins late draws the board from one whole frame", () => {
  const history = randomHistory(120);
  const session = new ReplaySession(BOARD, indexOf(history.bytes));
  // Another client has been scrubbing; this one missed every frame so far.
  for (const point of [5, 40, 41, 90]) session.seek({ index: point });
  const late = new Screen();
  late.seq = 4;
  const whole = session.seek({ index: 90 }, true);
  assertEquals(whole.full, true);
  assertEquals(whole.seq, 5, "the frame count runs on for every client");
  late.apply(whole);
  assertEquals(late.view(), viewOf(present(history.states[90], "state")));
  // After it, frames are patches again and keep the late client right.
  for (const point of [91, 60, history.states.length - 1]) {
    const frame = session.seek({ index: point });
    assertEquals(frame.full, false);
    late.apply(frame);
    assertEquals(late.view(), viewOf(present(history.states[point], "state")), `point ${point}`);
  }
});

Deno.test("replay: a whole frame before the board existed or past its end is still whole", () => {
  const history = randomHistory(10);
  const session = new ReplaySession(BOARD, indexOf(history.bytes));
  session.seek({ index: 3 });
  const before = session.seek({ index: -50 }, true);
  assertEquals([before.full, before.index, before.clamped, before.blocks.length], [
    true,
    -1,
    true,
    0,
  ]);
  const after = session.seek({ time: Number.MAX_SAFE_INTEGER }, true);
  assertEquals([after.full, after.index], [true, history.states.length - 1]);
  assertEquals(after.removed, [], "a whole frame takes nothing away");
});

Deno.test("replay: each timeline entry carries the replica tag its change's peer holds", () => {
  const replica = "01JB8Q00000000000000000AAA";
  const board = Board.create(CrdtDocument.create(replica));
  board.addBlock({ id: "n0", kind: "note", x: 0, y: 0, w: 10, h: 10, text: "1" });
  board.commit("one");
  const entries = indexOf(board.document.exportSnapshot()).entries(0, 10, null);
  assert(entries.length > 0);
  assert(
    entries.every((entry) => entry.writer === writerTagText(replica)),
    JSON.stringify(entries),
  );
});
