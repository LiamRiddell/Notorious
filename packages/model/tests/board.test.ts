import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  BLOCK_FIELDS,
  type BlockInput,
  Board,
  BoardError,
  CrdtDocument,
  MAX_COORDINATE,
  MAX_TEXT,
  seededRandom,
  settleParents,
} from "../module.ts";
import { LoroMap } from "loro-crdt";
import { loroOf } from "../src/crdt.ts";

const note = (id: string, extra: Partial<BlockInput> = {}): BlockInput => ({
  id,
  kind: "note",
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  ...extra,
});

/**
 * A second replica of a board, from everything the first has.
 */
function replicaOf(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

/**
 * Two replicas of one board, and a way to exchange everything between them.
 */
function pair(): { first: Board; second: Board; sync: () => void } {
  const first = Board.create();
  // The second starts from the first one's first change, so it has the board's meta.
  const second = replicaOf(first);
  const sync = () => {
    first.commit();
    second.commit();
    second.document.import(first.document.exportSince(null));
    first.document.import(second.document.exportSince(null));
  };
  return { first, second, sync };
}

Deno.test("board: adds, reads, moves, resizes and folds a block", () => {
  const board = Board.create();
  board.addBlock(note("n1", { title: "Trip", text: "2 x £640", x: 40, y: -20 }));
  board.moveBlock("n1", 100, 200);
  board.resizeBlock("n1", 400, 300);
  board.setCollapsed("n1", true);
  board.setTitle("n1", "Japan");
  // Every field reads back as it was last set, and an unlocked block names nobody.
  board.commit();
  assertEquals(board.block("n1"), {
    id: "n1",
    kind: "note",
    x: 100,
    y: 200,
    w: 400,
    h: 300,
    title: "Japan",
    text: "2 x £640",
    parent: null,
    collapsed: true,
    z: "V1",
    locked: false,
    lockedBy: null,
    style: {},
  });
  assertEquals(board.blockCount, 1);
});

Deno.test("board: text edits insert and delete by character", () => {
  const board = Board.create();
  board.addBlock(note("n1", { text: "Hotel" }));
  board.insertText("n1", 5, ": 9 nights");
  board.deleteText("n1", 0, 1);
  board.insertText("n1", 0, "h");
  assertEquals(board.block("n1")?.text, "hotel: 9 nights");
  assertThrows(() => board.insertText("n1", 99, "x"), BoardError, "position");
  assertThrows(() => board.deleteText("n1", 2, 999), BoardError, "length");
  assertThrows(() => board.insertText("n1", 1.5, "x"), BoardError, "whole");
});

Deno.test("board: frames contain blocks, and removing a block cleans up after it", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400 });
  board.addBlock(note("n1", { parent: "f1" }));
  board.addBlock(note("n2"));
  board.addConnector("c1", "n1", "n2", "then");
  assertEquals(board.block("n1")?.parent, "f1");
  assertEquals([...board.connectors().keys()], ["c1"]);
  board.removeBlock("f1");
  assertEquals(board.block("n1")?.parent, null);
  board.removeBlock("n2");
  assertEquals(board.connectors().size, 0);
});

Deno.test("board: refuses a parent that is not a frame, is itself, or makes a loop", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400 });
  board.addBlock({ id: "f2", kind: "frame", x: 0, y: 0, w: 640, h: 400, parent: "f1" });
  board.addBlock(note("n1"));
  assertThrows(() => board.addBlock(note("n2", { parent: "n1" })), BoardError, "not a frame");
  assertThrows(() => board.setParent("f1", "f1"), BoardError, "itself");
  assertThrows(() => board.setParent("f1", "f2"), BoardError, "loop");
  assertThrows(() => board.addBlock(note("n3", { parent: "gone" })), BoardError, "no block");
});

Deno.test("board: two replicas that frame each other's frames settle on the same parents", () => {
  const { first, second, sync } = pair();
  first.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400 });
  first.addBlock({ id: "f2", kind: "frame", x: 0, y: 0, w: 640, h: 400 });
  sync();
  first.setParent("f1", "f2");
  second.setParent("f2", "f1");
  sync();
  const fromFirst = first.blocks();
  assertEquals(fromFirst, second.blocks());
  // The loop is broken at its smallest id, so exactly one parent survives.
  assertEquals(fromFirst.get("f1")?.parent, null);
  assertEquals(fromFirst.get("f2")?.parent, "f1");
});

Deno.test("board: settleParents drops missing, non-frame and looping parents", () => {
  const base = {
    kind: "frame" as const,
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    title: "",
    text: "",
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
  const blocks = new Map([
    ["a", { ...base, id: "a", parent: "c" }],
    ["b", { ...base, id: "b", parent: "a" }],
    ["c", { ...base, id: "c", parent: "b" }],
    ["d", { ...base, id: "d", parent: "missing" }],
    ["e", { ...base, id: "e", kind: "note" as const, parent: null }],
    ["f", { ...base, id: "f", parent: "e" }],
  ]);
  // a, b and c form a loop, broken at its smallest id; d's parent is missing; f's is a note.
  const settled = settleParents(blocks);
  assertEquals(settled.get("a")?.parent, null);
  assertEquals(settled.get("b")?.parent, "a");
  assertEquals(settled.get("c")?.parent, "b");
  assertEquals(settled.get("d")?.parent, null);
  assertEquals(settled.get("f")?.parent, null);
  assertEquals(settleParents(new Map()).size, 0);
});

Deno.test("board: concurrent moves and text edits merge to one result", () => {
  const { first, second, sync } = pair();
  first.addBlock(note("n1", { text: "Rail pass" }));
  sync();
  first.moveBlock("n1", 10, 10);
  second.moveBlock("n1", 20, 20);
  first.insertText("n1", 0, "JR ");
  second.insertText("n1", 9, ": £310");
  sync();
  assertEquals(first.blocks(), second.blocks());
  assertEquals(first.block("n1")?.text, "JR Rail pass: £310");
});

Deno.test("board: refuses bad ids, kinds, numbers and text by name", () => {
  const board = Board.create();
  for (const id of ["", "a b", "x".repeat(65), "../x", "a\u200Bb", "é"]) {
    assertThrows(() => board.addBlock(note(id)), BoardError, "id", JSON.stringify(id));
  }
  assertThrows(
    () => Reflect.apply(board.addBlock, board, [{ ...note("n1"), kind: "kanban" }]),
    BoardError,
    "note, a sticky, a frame, a board link, a text block, a group or a link card",
  );
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE) continue;
    assertThrows(() => board.addBlock(note("n1", { x: value })), BoardError, "x");
  }
  // Sizes must be at least 1 and at most a million.
  for (const w of [0, -1, 0.5, 1e6 + 1, Number.NaN]) {
    assertThrows(() => board.addBlock(note("n1", { w })), BoardError, "w");
  }
  board.addBlock(note("n0", { x: -0 }));
  assert(Object.is(board.block("n0")?.x, 0), "negative zero is stored as zero");
  assertThrows(() => board.addBlock(note("n0")), BoardError, "exists");
  assertThrows(() => board.addBlock(note("n2", { text: "\uD800" })), BoardError, "broken");
  assertThrows(
    () => board.addBlock(note("n3", { text: "x".repeat(MAX_TEXT + 1) })),
    BoardError,
    "at most",
  );
  for (const value of VALUE_EDGES) {
    if (typeof value === "string") continue;
    assertThrows(() => Reflect.apply(board.setTitle, board, ["n0", value]), BoardError);
  }
});

Deno.test("board: hostile: prototype words are ordinary ids and leave the prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const safe = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of safe) board.addBlock(note(word, { title: word, text: word }));
    board.commit();
    const blocks = board.blocks();
    assertEquals(blocks.size, safe.length);
    for (const word of safe) assertEquals(board.block(word)?.title, word);
    const copy = replicaOf(board);
    assertEquals(copy.blocks(), blocks);
    assertEquals(board.block("hasOwnProperty")?.id, "hasOwnProperty");
  });
});

Deno.test("board: hostile: markup and look-alike text is stored as text", () => {
  const board = Board.create();
  TEXT_EDGES.filter((edge) => edge.length <= 1000 && edge !== "\uD800").forEach((text, i) => {
    board.addBlock(note(`t${i}`, { text, title: text.slice(0, 500) }));
    assertEquals(board.block(`t${i}`)?.text, text);
  });
});

Deno.test("board: reads a document that says it is not a board as a refusal", () => {
  assertThrows(() => Board.open(CrdtDocument.create()), Error, "not a board");
});

Deno.test("board: cheap lookups read one block, tolerating what is missing or hostile", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 10, h: 10 });
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "hello", parent: "f" });
  board.addBlock({ id: "__proto__", kind: "sticky", x: 0, y: 0, w: 1, h: 1, parent: "f" });
  board.addConnector("c", "a", "f");
  // Each lookup also answers for an id that is missing, malformed or a prototype name.
  assertEquals(board.parentOf("a"), "f");
  assertEquals(board.parentOf("f"), null);
  assertEquals(board.parentOf("missing"), null);
  assertEquals(board.parentOf("../a"), null);
  assertEquals(board.childrenOf("f").sort(), ["__proto__", "a"]);
  assertEquals(board.childrenOf("a"), []);
  assertEquals([board.hasBlock("a"), board.hasBlock("c"), board.hasBlock("")], [
    true,
    false,
    false,
  ]);
  assertEquals([
    board.hasConnector("c"),
    board.hasConnector("a"),
    board.hasConnector("x".repeat(65)),
  ], [
    true,
    false,
    false,
  ]);
  assertEquals([board.textLength("a"), board.textLength("missing")], [5, -1]);
  assertEquals([board.kindOf("f"), board.kindOf("__proto__"), board.kindOf("constructor")], [
    "frame",
    "sticky",
    undefined,
  ]);
});

Deno.test("board: one block reads with the same parent as the whole board settles", () => {
  // Two replicas each nest random frames in each other, which leaves loops, chains into
  // loops and nesting several levels deep once merged.
  let looped = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const random = seededRandom(seed);
    const { first, second, sync } = pair();
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    for (const id of ids) first.addBlock({ id, kind: "frame", x: 0, y: 0, w: 9, h: 9 });
    first.addBlock(note("n", { parent: "a" }));
    sync();
    for (const replica of [first, second]) {
      for (let step = 0; step < 6; step++) {
        const child = ids[Math.floor(random() * ids.length)] ?? "a";
        const parent = ids[Math.floor(random() * ids.length)] ?? "a";
        // A replica refuses a loop it can see; the merge makes the ones it cannot.
        try {
          replica.setParent(child, random() < 0.2 ? null : parent);
        } catch {
          // Refused: a loop on this replica.
        }
      }
    }
    sync();
    const settled = first.blocks();
    for (const id of [...ids, "n"]) assertEquals(first.block(id), settled.get(id), `seed ${seed}`);
    if (ids.some((id) => first.parentOf(id) !== null && settled.get(id)?.parent === null)) {
      looped++;
    }
  }
  assert(looped > 0, "some seeds leave a loop for the read to settle");
});

Deno.test("board: reads one connector, and none whose end is gone", () => {
  const board = Board.create();
  board.addBlock(note("n1"));
  board.addBlock(note("n2"));
  board.addConnector("c1", "n1", "n2", "because");
  const read = present(board.connector("c1"), "the connector");
  // A connector added without a key goes above every block of the upper band.
  assertEquals(read, {
    id: "c1",
    from: "n1",
    to: "n2",
    label: "because",
    // Its one label sits at the middle (ADR-0176).
    labels: [{ id: "label", text: "because", position: 0.5 }],
    z: read.z,
    fromAnchor: "auto",
    toAnchor: "auto",
  });
  assert(read.z > (board.block("n2")?.z ?? ""), "the connector stacks above the blocks");
  assertEquals(board.connector("c1"), board.connectors().get("c1"));
  for (const id of ["c2", "", "__proto__", "constructor", "a".repeat(65), 7]) {
    assertEquals(Reflect.apply(board.connector, board, [id]), undefined, String(id));
  }
  board.removeBlock("n2");
  assertEquals(board.connector("c1"), undefined);
});

Deno.test("board: fieldOf reads one stored field of a block, and nothing for no block", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 10, y: 20, w: 200, h: 100, title: "Plan" });
  // Every field in BLOCK_FIELDS order; a field the sticky does not store reads null.
  assertEquals(
    BLOCK_FIELDS.map((field) => board.fieldOf("s1", field)),
    [
      10,
      20,
      200,
      100,
      "Plan",
      false,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ],
  );
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 1_000, h: 1_000 });
  board.setParent("s1", "f1");
  assertEquals(board.fieldOf("s1", "parent"), "f1");
  assertEquals(board.fieldOf("gone", "x"), undefined);
  assertEquals(board.fieldOf("", "x"), undefined);
});

Deno.test("board: hostile: fieldOf never reads a field it does not name, or an inherited one", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 100, text: "secret" });
  expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "text", "kind", "style.fill"]) {
      assertEquals(Reflect.apply(board.fieldOf, board, ["s1", word]), undefined, word);
      assertEquals(board.fieldOf(word, "x"), undefined, word);
    }
  });
});

Deno.test("board: a revert inside an indexed run forgets the links the undone edits changed (#653)", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400 });
  board.addBlock({ id: "a", kind: "sticky", x: 10, y: 10, w: 100, h: 100, parent: "f1" });
  board.addBlock({ id: "b", kind: "sticky", x: 200, y: 10, w: 100, h: 100, parent: "f1" });
  board.commit("made");
  board.indexed(() => {
    assertEquals(board.childrenOf("f1").sort(), ["a", "b"]);
    const mark = board.document.mark();
    // Removing the frame hands its stickies to the board; the kept links follow.
    board.removeBlock("f1");
    assertEquals(board.childrenOf("f1"), []);
    board.revertTo(mark, "reverted");
    // The frame and its stickies are back, and the links read them again rather than stale.
    assertEquals(board.childrenOf("f1").sort(), ["a", "b"]);
    assertEquals(board.block("a")?.parent, "f1");
  });
  assertEquals(board.childrenOf("f1").sort(), ["a", "b"]);
});

Deno.test("board: a revert to a mark of another document is refused, the links untouched", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400 });
  board.addBlock({ id: "a", kind: "sticky", x: 10, y: 10, w: 100, h: 100, parent: "f1" });
  const other = Board.create().document.mark();
  board.indexed(() => {
    assertEquals(board.childrenOf("f1"), ["a"]);
    assertThrows(() => board.revertTo(other));
    assertEquals(board.childrenOf("f1"), ["a"]);
  });
});

Deno.test("board: blockIds lists every stored block without reading one", async () => {
  assertEquals(Board.create().blockIds(), []);
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 10, h: 10 });
  board.addBlock(note("a", { parent: "f" }));
  board.addBlock(note("gone"));
  for (const word of PROTOTYPE_WORDS) board.addBlock(note(word));
  board.addConnector("c", "a", "f");
  board.removeBlock("gone");
  board.commit();
  // The same ids, in the same order, as the whole board reads; connectors are not blocks.
  assertEquals(board.blockIds(), [...board.blocks().keys()]);
  assert(!board.blockIds().includes("c") && !board.blockIds().includes("gone"));
  await expectPrototypeUntouched(() => board.blockIds());
});

Deno.test("board: hostile: blockIds skips stored keys that are no block id or no block", () => {
  const board = Board.create();
  board.addBlock(note("a"));
  const blocks = loroOf(board.document).getMap("blocks");
  // Written past the board's own checks, as another build or a hand-edited file could.
  blocks.set("../escape", "not a block");
  blocks.set("x".repeat(65), "too long");
  blocks.set("plain", 7);
  blocks.setContainer("bad", new LoroMap());
  board.commit();
  // `bad` is stored as a block, so it is listed; only reading it finds it holds none.
  assertEquals(board.blockIds().sort(), ["a", "bad"]);
  assertEquals(board.block("bad"), undefined);
});
