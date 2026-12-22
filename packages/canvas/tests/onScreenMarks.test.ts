/**
 * @module
 * The marked blocks on screen (#1313): `takeOnScreen` walks the smaller of a board-wide set and
 * the blocks on screen and asks the other, so a fully locked board zoomed in on a few blocks
 * visits those few, and a board with a few locked blocks zoomed out visits only those. Each set
 * records the ids it is asked about, which are the ids the other set walked. The cap, a mark
 * a block does not carry and hostile ids, caps and sizes give honest answers.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { takeOnScreen } from "../src/onScreenMarks.ts";

/**
 * A set that records every id it is asked whether it holds, oldest first.
 */
class WatchedSet extends Set<string> {
  readonly asked: string[] = [];

  /**
   * Whether the set holds `id`, recorded.
   */
  override has(id: string): boolean {
    this.asked.push(id);
    return super.has(id);
  }
}

/**
 * The ids `block-0` to `block-<count - 1>`, watched.
 */
function blocks(count: number, from = 0): WatchedSet {
  const ids = new WatchedSet();
  for (let at = from; at < from + count; at++) ids.add(`block-${at}`);
  return ids;
}

const BOARD_SIZE = 10_000;
const CAP = 1_000;

Deno.test("on screen marks: a fully locked board zoomed in on a few blocks visits those few", () => {
  const locked = blocks(BOARD_SIZE);
  const visible = new WatchedSet(["block-41", "block-42", "block-43"]);
  const taken: string[] = [];
  const badges = takeOnScreen(locked, visible, CAP, (id) => {
    taken.push(id);
    return id;
  });
  assertEquals(badges, ["block-41", "block-42", "block-43"]);
  // The blocks on screen were walked and the locked set asked about each, nothing more.
  assertEquals(locked.asked, ["block-41", "block-42", "block-43"]);
  assertEquals(visible.asked, []);
  assertEquals(taken, ["block-41", "block-42", "block-43"]);
});

Deno.test("on screen marks: a few locked blocks on a board zoomed out visit only those", () => {
  const locked = new WatchedSet(["block-7", "gone", "block-9000"]);
  const visible = blocks(BOARD_SIZE);
  const badges = takeOnScreen(locked, visible, CAP, (id) => id);
  // A locked block off screen is asked about and left out.
  assertEquals(badges, ["block-7", "block-9000"]);
  assertEquals(visible.asked, ["block-7", "gone", "block-9000"]);
  assertEquals(locked.asked, []);
});

Deno.test("on screen marks: sets of one size walk the marked set, in its order", () => {
  const marked = new WatchedSet(["c", "a", "b"]);
  const visible = new WatchedSet(["a", "b", "c"]);
  assertEquals(takeOnScreen(marked, visible, CAP, (id) => id), ["c", "a", "b"]);
  assertEquals(visible.asked, ["c", "a", "b"]);
  assertEquals(marked.asked, []);
  // Walking the blocks on screen keeps their order.
  const fewer = new WatchedSet(["b", "a"]);
  assertEquals(takeOnScreen(marked, fewer, CAP, (id) => id), ["b", "a"]);
});

Deno.test("on screen marks: the walk stops at the cap, and a block with no mark is not counted", () => {
  const locked = blocks(BOARD_SIZE);
  const visible = blocks(BOARD_SIZE);
  let asked = 0;
  const badges = takeOnScreen(locked, visible, CAP, (id) => {
    asked++;
    return id;
  });
  assertEquals(badges.length, CAP);
  assertEquals(asked, CAP);
  assertEquals(visible.asked.length, CAP);
  // Every other block is too small to carry a badge: the walk goes on to find the cap's worth.
  const everyOther = takeOnScreen(blocks(BOARD_SIZE), blocks(BOARD_SIZE), 10, (id) => {
    const at = Number(id.slice("block-".length));
    return at % 2 === 0 ? at : undefined;
  });
  assertEquals(everyOther, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
});

Deno.test("on screen marks: a cap that is no number above 0 takes nothing, and rounds down", () => {
  const locked = blocks(20);
  const visible = blocks(20);
  for (const cap of [0, -1, -0, 0.5, Number.NaN, Number.NEGATIVE_INFINITY]) {
    let asked = 0;
    const taken = takeOnScreen(locked, visible, cap, (id) => {
      asked++;
      return id;
    });
    assertEquals([taken.length, asked], [0, 0], String(cap));
  }
  assertEquals(takeOnScreen(locked, visible, 2.9, (id) => id).length, 2);
  assertEquals(takeOnScreen(locked, visible, Number.POSITIVE_INFINITY, (id) => id).length, 20);
  for (const cap of NUMERIC_EDGES) {
    const taken = takeOnScreen(locked, visible, cap, (id) => id);
    const expected = Math.floor(cap) > 0 ? Math.min(20, Math.floor(cap)) : 0;
    assertEquals(taken.length, expected, String(cap));
  }
});

Deno.test("on screen marks: nothing marked or nothing on screen asks nothing", () => {
  const empty = new WatchedSet();
  const board = blocks(BOARD_SIZE);
  let asked = 0;
  const count = (id: string) => {
    asked++;
    return id;
  };
  assertEquals(takeOnScreen(empty, board, CAP, count), []);
  assertEquals(takeOnScreen(board, empty, CAP, count), []);
  assertEquals([asked, board.asked.length, empty.asked.length], [0, 0, 0]);
});

Deno.test("on screen marks: a board locked, reacted to and folded whole, zoomed in on a few", () => {
  // The hostile board: all 10,000 blocks carry every mark, and four are on screen.
  const locked = blocks(BOARD_SIZE);
  const reacted = blocks(BOARD_SIZE);
  const folded = blocks(BOARD_SIZE);
  const visible = new WatchedSet(["block-0", "block-5000", "block-9999", "off-board"]);
  for (const marked of [locked, reacted, folded]) {
    const marks = takeOnScreen(marked, visible, CAP, (id) => ({ id }));
    assertEquals(marks.map((mark) => mark.id), ["block-0", "block-5000", "block-9999"]);
    assertEquals(marked.asked.length, visible.size);
  }
  // Each frame asked about 12 ids in all, not 30,000.
  assertEquals(locked.asked.length + reacted.asked.length + folded.asked.length, 12);
  assertEquals(visible.asked, []);
});

Deno.test("on screen marks: hostile ids are only ids", async () => {
  const hostile = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "blockа", "<script>alert(1)</script>"];
  const marked = new Set(hostile);
  // Only the look-alike's plain twin is on screen, with every prototype word.
  const visible = new Set([...PROTOTYPE_WORDS, "blocka"]);
  await expectPrototypeUntouched(() => {
    const taken = takeOnScreen(marked, visible, CAP, (id) => id);
    assertEquals(taken, [...new Set(PROTOTYPE_WORDS)]);
  });
  // A mark that is a falsy value other than undefined still counts.
  assertEquals(takeOnScreen(new Set(["a", "b"]), new Set(["a", "b"]), CAP, () => 0), [0, 0]);
  assertEquals(takeOnScreen(new Set(["a"]), new Set(["a"]), CAP, () => null), [null]);
});
