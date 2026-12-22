/**
 * @module
 * `replay.compare` names every block whose fields differ between two points (#836): a block whose
 * style, rotation, lock, stacking key, fold, link, frame options, size, title, parent or text
 * changed is changed, one whose place changed is moved, and one set and set back between the two
 * points is neither. Checked edit by edit, against the live board over a random history of every
 * kind of edit, in both directions, and with ids named for inherited properties.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { type Block, Board, BoardHistoryReader, seededRandom } from "@notorious/model";
import { ReplayIndex, ReplaySession } from "../module.ts";
import { sameFields } from "../src/sameFields.ts";

const BOARD = "01JB8Q00000000000000000BEN";

function indexOf(bytes: Uint8Array): ReplayIndex {
  const reader = BoardHistoryReader.open(bytes);
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return index;
}

/**
 * How many steps the tests have committed, so each commit message differs.
 */
let steps = 0;

/**
 * Commits the board's pending edits as a history step of their own: Loro joins a writer's
 * changes made within a second that carry the same message, so each step names its own.
 */
function commitStep(board: Board): void {
  steps++;
  board.commit(`step ${steps}`);
}

/**
 * A board holding a sticky "a", a text block "s" and a frame "f", committed as one change.
 */
function startingBoard(ids: { sticky: string; turns: string; frame: string }): Board {
  const board = Board.create();
  board.addBlock({ id: ids.sticky, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: ids.turns, kind: "textBlock", x: 300, y: 0, w: 200, h: 200 });
  board.addBlock({ id: ids.frame, kind: "frame", x: 0, y: 400, w: 800, h: 600 });
  commitStep(board);
  return board;
}

/**
 * What compare answers between the starting board (change 1, after the board's creation) and
 * the last change, and from the last back.
 */
function compared(board: Board) {
  const index = indexOf(board.document.exportSnapshot());
  const session = new ReplaySession(BOARD, index);
  const last = index.length - 1;
  return {
    forwards: session.compare({ index: 1 }, { index: last }),
    backwards: session.compare({ index: last }, { index: 1 }),
  };
}

/**
 * One edit to the starting board, and the block it should name as changed.
 */
const EDITS: [string, string, (board: Board) => void][] = [
  ["restyled", "a", (board) => board.setStyle("a", { fill: "blue" })],
  ["turned", "s", (board) => board.rotateBlock("s", 45)],
  ["locked", "a", (board) => board.setLocked("a", true, { kind: "person", name: "Ana" })],
  ["restacked", "a", (board) => board.setZ("block", "a", "V")],
  ["folded", "a", (board) => board.setFolded("a", true)],
  ["linked", "a", (board) => board.setHref("a", "https://example.com/plan")],
  ["framed differently", "f", (board) => board.setFrameOptions("f", { contentHidden: true })],
  ["resized", "a", (board) => board.resizeBlock("a", 300, 300)],
  ["renamed", "f", (board) => board.setTitle("f", "Week one")],
  ["put in a frame", "a", (board) => board.setParent("a", "f")],
  ["collapsed", "f", (board) => board.setCollapsed("f", true)],
  ["typed into", "a", (board) => board.insertText("a", 0, "Flights")],
];

for (const [what, id, edit] of EDITS) {
  Deno.test(`replay compare: a block ${what} between two points is changed`, () => {
    const board = startingBoard({ sticky: "a", turns: "s", frame: "f" });
    edit(board);
    commitStep(board);
    const { forwards, backwards } = compared(board);
    assertEquals(forwards.changed, [id]);
    assertEquals(backwards.changed, [id], "the same block either way");
    assertEquals([forwards.moved, forwards.added, forwards.removed], [[], [], []]);
  });
}

Deno.test("replay compare: a block only moved is moved, not changed", () => {
  const board = startingBoard({ sticky: "a", turns: "s", frame: "f" });
  board.moveBlock("a", 40, 50);
  commitStep(board);
  const { forwards } = compared(board);
  assertEquals([forwards.moved, forwards.changed], [["a"], []]);
});

Deno.test("replay compare: a field set and set back between the points is not a change", () => {
  const board = startingBoard({ sticky: "a", turns: "s", frame: "f" });
  board.rotateBlock("s", 45);
  board.setLocked("a", true, { kind: "agent", name: "Bot" });
  board.setFolded("a", true);
  commitStep(board);
  board.rotateBlock("s", 0);
  board.setLocked("a", false, null);
  board.setFolded("a", false);
  commitStep(board);
  const { forwards } = compared(board);
  assertEquals(forwards.changed, []);
  // Between the starting board and the middle change, both blocks did change.
  const index = indexOf(board.document.exportSnapshot());
  const middle = new ReplaySession(BOARD, index).compare({ index: 1 }, { index: 2 });
  assertEquals(middle.changed, ["a", "s"]);
});

/**
 * Makes one random edit of any kind the compare should see; a refused edit is left out.
 */
function randomEdit(board: Board, random: () => number, step: number): void {
  const ids = ["a", "b", "s", "f"];
  const id = present(ids[Math.floor(random() * ids.length)], "id");
  const roll = Math.floor(random() * 11);
  const edits: (() => void)[] = [
    () => board.moveBlock(id, Math.floor(random() * 100), 0),
    () => board.setStyle(id, { fill: random() < 0.5 ? "blue" : "red" }),
    () => board.rotateBlock("s", Math.floor(random() * 4) * 45),
    () => board.setLocked(id, random() < 0.5, { kind: "person", name: "Ana" }),
    () => board.setZ("block", id, random() < 0.5 ? "V" : "W"),
    () => board.setFolded(id, random() < 0.5),
    () => board.setHref(id, random() < 0.5 ? null : "https://example.com"),
    () => board.setTitle(id, `T${step % 3}`),
    () => board.resizeBlock(id, 100 + Math.floor(random() * 3), 100),
    () => board.insertText(id, 0, "x"),
    () => board.setParent(id, random() < 0.5 ? null : "f"),
  ];
  try {
    edits[roll]?.();
  } catch {
    // An edit the board refuses (a frame into itself, a style a kind does not take) is skipped.
  }
}

/**
 * A block's fields a compare calls changed when they differ: all but its place.
 */
function fieldsOf(block: Block): Omit<Block, "x" | "y" | "parent"> {
  const { x: _x, y: _y, parent: _parent, ...fields } = block;
  return fields;
}

Deno.test("replay compare: over a random history, exactly the blocks with a field changed are named", () => {
  const random = seededRandom(17);
  const board = Board.create();
  const states: ReadonlyMap<string, Block>[] = [board.blocks()];
  for (
    const [id, kind] of [["a", "sticky"], ["b", "note"], ["s", "textBlock"], [
      "f",
      "frame",
    ]] as const
  ) {
    board.addBlock({ id, kind, x: 0, y: 0, w: 100, h: 100 });
  }
  commitStep(board);
  states.push(board.blocks());
  for (let step = 0; step < 150; step++) {
    const before = board.document.changeCount();
    randomEdit(board, random, step);
    commitStep(board);
    if (board.document.changeCount() > before) states.push(board.blocks());
  }
  const index = indexOf(board.document.exportSnapshot());
  assertEquals(index.length, states.length);
  const session = new ReplaySession(BOARD, index);
  for (let round = 0; round < 200; round++) {
    const from = Math.floor(random() * index.length);
    const to = Math.floor(random() * index.length);
    const old = present(states[from], "state");
    const now = present(states[to], "state");
    // Changed: a field other than the place differs, or the parent as stored does.
    const expected = [...now.keys()].filter((id) => {
      const was = old.get(id);
      const is = present(now.get(id), "block");
      const stored = index.fieldsAt(id, from)?.parent !== index.fieldsAt(id, to)?.parent;
      return was !== undefined && (stored || !sameFields(fieldsOf(was), fieldsOf(is)));
    }).sort();
    assertEquals(
      session.compare({ index: from }, { index: to }).changed,
      expected,
      `${from}>${to}`,
    );
    assertEquals(
      session.compare({ index: to }, { index: from }).changed,
      expected,
      `${to}>${from}`,
    );
  }
});

Deno.test("replay compare: hostile: blocks named for inherited properties are compared as data", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const board = startingBoard({ sticky: word, turns: `${word}_s`, frame: `${word}_f` });
      board.setStyle(word, { fill: "blue" });
      board.rotateBlock(`${word}_s`, 90);
      board.setLocked(`${word}_f`, true, { kind: "agent", name: word });
      commitStep(board);
      const { forwards } = compared(board);
      assertEquals(forwards.changed, [word, `${word}_f`, `${word}_s`].sort(), word);
    }
  });
});

Deno.test("replay compare: a thousand blocks restyled at once are each named", () => {
  const board = Board.create();
  const ids = Array.from({ length: 1_000 }, (_, i) => `n${i}`);
  for (const [i, id] of ids.entries()) {
    board.addBlock({ id, kind: "sticky", x: i, y: 0, w: 10, h: 10 });
  }
  commitStep(board);
  for (const id of ids) board.setStyle(id, { fill: "blue" });
  commitStep(board);
  // Loro may split a large step into several changes, so the start is the last point at which
  // every block exists and none is restyled yet.
  const index = indexOf(board.document.exportSnapshot());
  let start = -1;
  for (let point = 0; point < index.length; point++) {
    const fields = ids.map((id) => index.fieldsAt(id, point));
    if (fields.every((block) => block !== null && block.style.fill === undefined)) start = point;
  }
  assert(start >= 0, "the unstyled board is a point in the history");
  const result = new ReplaySession(BOARD, index).compare({ index: start }, {
    index: index.length - 1,
  });
  assertEquals(result.changed, [...ids].sort());
  assertEquals(result.moved, []);
});
