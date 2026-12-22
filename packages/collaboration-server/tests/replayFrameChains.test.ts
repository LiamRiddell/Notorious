/**
 * @module
 * Replay settles chains and loops of frames by the board's rule, however long they are (#835):
 * a block keeps the parent it names unless that parent is missing or not a frame, or the block
 * has the smallest id on a loop of frames. Two replicas that each nest frames within the limit
 * can merge into a chain or loop longer than 64, and the replay walks it whole, as the board
 * does, rather than stopping at 64 and keeping the parent. Each frame of a chain is walked once
 * per point, so a whole frame of a chain thousands deep stays linear.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type Block,
  type BlockKind,
  Board,
  BoardHistoryReader,
  CrdtDocument,
  type HistoryBlock,
  seededRandom,
  settleParents,
} from "@notorious/model";
import type { BlockView } from "@notorious/protocol";
import { ReplayIndex, ReplaySession } from "../module.ts";
import { settlePath } from "../src/replayIndex.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * Each block's parent by id.
 */
type Parents = Map<string, string | null>;

function indexOf(bytes: Uint8Array): ReplayIndex {
  const reader = BoardHistoryReader.open(bytes);
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return index;
}

/**
 * A block's fields as the history reader hands them out, inside `parent`.
 */
function fieldsOf(id: string, parent: string | null, kind: BlockKind = "frame"): HistoryBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    parent,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * An index of one change that adds `blocks`, as plain data, the way a hostile or merged
 * document could hold them: any parents, loops and depths.
 */
function indexHolding(blocks: readonly HistoryBlock[]): ReplayIndex {
  const index = new ReplayIndex();
  index.add({
    peer: "1",
    counter: 0,
    length: 1,
    time: 1,
    message: null,
    blocks: new Map(blocks.map((block) => [block.id, block])),
    texts: new Map(),
    connectors: new Map(),
  });
  return index;
}

/**
 * The parent each block keeps in a replay frame at point 0.
 */
function replayedParents(index: ReplayIndex, ids: readonly string[]): Parents {
  return new Map(ids.map((id) => [id, index.blockAt(id, 0)?.parent ?? null]));
}

/**
 * The parent each block keeps by the board's own rule (`settleParents`).
 */
function boardParents(blocks: readonly HistoryBlock[]): Parents {
  const settled = settleParents(
    new Map(blocks.map((block): [string, Block] => [block.id, { ...block, text: "" }])),
  );
  return new Map([...settled].map(([id, block]) => [id, block.parent]));
}

Deno.test("replay frame chains: settlePath keeps every parent below the top of a chain", () => {
  const keeps = new Map<string, boolean>();
  settlePath(["c", "b", "a"], null, keeps);
  assertEquals([...keeps], [["c", true], ["b", true], ["a", false]]);
});

Deno.test("replay frame chains: settlePath breaks a loop at its smallest id only", () => {
  const keeps = new Map<string, boolean>();
  // x leads into the loop d > b > c > d, which it is not part of.
  settlePath(["x", "d", "b", "c"], 1, keeps);
  assertEquals([...keeps], [["x", true], ["d", true], ["b", false], ["c", true]]);
  const alone = new Map<string, boolean>();
  settlePath(["a"], 0, alone);
  assertEquals([...alone], [["a", false]], "a frame inside itself keeps no parent");
});

Deno.test("replay frame chains: settlePath on a chain reaching one already settled keeps all", () => {
  const keeps = new Map<string, boolean>([["top", false]]);
  settlePath(["c", "b"], -1, keeps);
  assertEquals([...keeps], [["top", false], ["c", true], ["b", true]]);
  const empty = new Map<string, boolean>();
  settlePath([], null, empty);
  settlePath([], -1, empty);
  assertEquals(empty.size, 0, "an empty path settles nothing");
});

Deno.test("replay frame chains: settlePath compares ids as the board sorts them", () => {
  // Capitals sort before small letters and digits before both, as `settleParents` sorts.
  const keeps = new Map<string, boolean>();
  settlePath(["b", "B", "_", "9"], 0, keeps);
  assertEquals(keeps.get("9"), false);
  assertEquals(["b", "B", "_"].map((id) => keeps.get(id)), [true, true, true]);
});

Deno.test("replay frame chains: framesAbove walks a chain past 64 frames to its top", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `f${String(i).padStart(3, "0")}`);
  const blocks = ids.map((id, i) => fieldsOf(id, i === 0 ? null : present(ids[i - 1], "frame")));
  const index = indexHolding(blocks);
  const above = index.framesAbove(present(ids.at(-1), "bottom"), 0);
  assertEquals(above.length, 199);
  assertEquals(above[0], ids[198], "nearest first");
  assertEquals(above.at(-1), ids[0]);
  assertEquals(index.framesAbove(present(ids[0], "top"), 0), []);
  assertEquals(index.framesAbove("missing", 0), []);
  assertEquals(index.framesAbove(present(ids[5], "frame"), -1), [], "before the history");
});

Deno.test("replay frame chains: framesAbove names each frame of a loop once", () => {
  const index = indexHolding([fieldsOf("a", "c"), fieldsOf("b", "a"), fieldsOf("c", "b")]);
  assertEquals(index.framesAbove("a", 0), ["c", "b", "a"]);
  assertEquals(index.framesAbove("self", 0), []);
  const looped = indexHolding([fieldsOf("self", "self")]);
  assertEquals(looped.framesAbove("self", 0), ["self"]);
});

Deno.test("replay frame chains: framesAbove stops where an earlier walk passed", () => {
  const index = indexHolding([
    fieldsOf("top", null),
    fieldsOf("middle", "top"),
    fieldsOf("left", "middle"),
    fieldsOf("right", "middle"),
  ]);
  const passed = new Set<string>();
  assertEquals(index.framesAbove("left", 0, passed), ["middle", "top"]);
  assertEquals(index.framesAbove("right", 0, passed), [], "middle and above are known");
  assertEquals([...passed].sort(), ["middle", "top"]);
});

Deno.test("replay frame chains: random parents, loops and kinds settle as the board settles them", () => {
  const random = seededRandom(23);
  const kinds: BlockKind[] = ["frame", "frame", "frame", "group", "note", "sticky"];
  for (let round = 0; round < 300; round++) {
    const count = 1 + Math.floor(random() * 40);
    const ids = Array.from({ length: count }, (_, i) => `b${Math.floor(random() * 1000)}x${i}`);
    const blocks = ids.map((id) => {
      const roll = random();
      // Most name another block; some name none, and some a block that is not there.
      const parent = roll < 0.7
        ? present(ids[Math.floor(random() * count)], "parent")
        : roll < 0.85
        ? null
        : "gone";
      return fieldsOf(id, parent, present(kinds[Math.floor(random() * kinds.length)], "kind"));
    });
    assertEquals(replayedParents(indexHolding(blocks), ids), boardParents(blocks), `${round}`);
  }
});

Deno.test("replay frame chains: a chain and a loop 20,000 frames long settle in one linear pass", () => {
  const ids = Array.from({ length: 20_000 }, (_, i) => `f${String(i).padStart(5, "0")}`);
  const chain = ids.map((id, i) => fieldsOf(id, i === 0 ? null : present(ids[i - 1], "frame")));
  // The same frames in a loop: the first inside the last.
  const loop = ids.map((id, i) => fieldsOf(id, present(ids.at(i - 1), "frame")));
  for (const [what, blocks] of [["chain", chain], ["loop", loop]] as const) {
    const index = indexHolding(blocks);
    const started = performance.now();
    const frame = new ReplaySession(BOARD, index).seek({ index: 0 });
    const spent = performance.now() - started;
    assertEquals(frame.blocks.length, ids.length);
    const kept = frame.blocks.filter((block) => block.parent !== null).length;
    assertEquals(kept, ids.length - 1, `${what}: only the top, or the smallest id, has no parent`);
    assertEquals(frame.blocks.find((block) => block.id === ids[0])?.parent ?? null, null);
    // Walking each chain once per block would take minutes here; one pass takes milliseconds.
    assertFasterThan(spent, 5_000, `${what} took ${spent} ms`);
  }
});

/**
 * Two replicas of a board with `count` frames: the first nests the first half in a chain, the
 * second the rest, and closes the loop when `loop` is set; merged into the first.
 */
function mergedFrames(count: number, loop: boolean): Board {
  const name = (i: number) => `f${String(i).padStart(3, "0")}`;
  const first = Board.create();
  for (let i = 1; i <= count; i++) {
    first.addBlock({ id: name(i), kind: "frame", x: 0, y: 0, w: 100, h: 100 });
  }
  first.commit("frames");
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  const half = Math.floor(count / 2);
  // Each replica nests at most `half` deep in its own view, within the board's limit of 64.
  for (let i = 2; i <= half; i++) first.setParent(name(i), name(i - 1));
  for (let i = half + 1; i <= count; i++) second.setParent(name(i), name(i - 1));
  if (loop) second.setParent(name(1), name(count));
  first.commit("first half");
  second.commit("second half");
  first.document.import(second.document.exportSince(null));
  return first;
}

/**
 * Every block's parent as frames draw them, applied from the first point to the last one at a
 * time (patches), and as one whole frame at the last point.
 */
function drawnParents(board: Board): { patched: Parents; whole: Parents } {
  const index = indexOf(board.document.exportSnapshot());
  const session = new ReplaySession(BOARD, index);
  const drawn = new Map<string, BlockView>();
  for (let point = -1; point < index.length; point++) {
    const frame = session.seek({ index: point });
    if (frame.full) drawn.clear();
    for (const id of frame.removed) drawn.delete(id);
    for (const block of frame.blocks) drawn.set(block.id, block);
  }
  const last = new ReplaySession(BOARD, index).seek({ index: index.length - 1 });
  return {
    patched: new Map([...drawn].map(([id, block]) => [id, block.parent])),
    whole: new Map(last.blocks.map((block) => [block.id, block.parent])),
  };
}

for (const loop of [true, false]) {
  const what = loop ? "loop" : "chain";
  Deno.test(`replay frame chains: a ${what} of 80 frames two replicas made settles as the board does`, () => {
    const board = mergedFrames(80, loop);
    const live = new Map([...board.blocks()].map(([id, block]) => [id, block.parent]));
    assertEquals(live.get("f001"), null, "the top, or the smallest id on the loop, has none");
    assertEquals(live.get("f080"), "f079");
    const { patched, whole } = drawnParents(board);
    assertEquals(whole, live);
    assertEquals(patched, live, "patches agree with the board too");
  });
}

Deno.test("replay frame chains: hostile: frames named for inherited properties in a loop", async () => {
  await expectPrototypeUntouched(() => {
    const ids = [...PROTOTYPE_WORDS];
    const blocks = ids.map((id, i) => fieldsOf(id, present(ids.at(i - 1), "frame")));
    const index = indexHolding(blocks);
    assertEquals(replayedParents(index, ids), boardParents(blocks));
    assertEquals(index.framesAbove("constructor", 0).length, ids.length);
  });
});
