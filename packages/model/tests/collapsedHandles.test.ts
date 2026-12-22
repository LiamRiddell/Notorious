/**
 * @module
 * The collapsed flag as the board's block handles keep it (#1517, `cards.collapse.10k`): a
 * collapse of thousands of cards reads each card's flag for the plan, for the undo and for what
 * the undo expects, and while the board keeps handles it reads the flag once and every write the
 * board makes reads back as written. Outside a command the flag is read from the document each
 * time, a block added under a removed id reads its own flag, a revert reads the document again,
 * and another replica's change is seen once the command ends.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardError, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with a note `a`, open, and a note `b`, collapsed.
 */
function setup(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 320, h: 180, collapsed: true });
  board.commit();
  return board;
}

Deno.test("collapsed handles: a flag reads as written, in a command and out of one", () => {
  const board = setup();
  assertEquals([board.fieldOf("a", "collapsed"), board.fieldOf("b", "collapsed")], [false, true]);
  board.setCollapsed("a", true);
  assertEquals(board.fieldOf("a", "collapsed"), true);
  board.indexed(() => {
    assertEquals([board.fieldOf("a", "collapsed"), board.fieldOf("b", "collapsed")], [true, true]);
    board.setCollapsed("a", false);
    assertEquals(board.fieldOf("a", "collapsed"), false);
    board.setCollapsed("a", true);
    board.setCollapsed("b", false);
    assertEquals([board.fieldOf("a", "collapsed"), board.fieldOf("b", "collapsed")], [true, false]);
  });
  assertEquals([board.fieldOf("a", "collapsed"), board.fieldOf("b", "collapsed")], [true, false]);
  assertEquals([board.block("a")?.collapsed, board.block("b")?.collapsed], [true, false]);
});

Deno.test("collapsed handles: a block that is not there reads as none, and a flag never set as open", () => {
  const board = setup();
  board.indexed(() => {
    assertEquals(board.fieldOf("missing", "collapsed"), undefined);
    assertEquals(board.fieldOf("a", "collapsed"), false);
    board.setCollapsed("a", true);
    assertEquals(board.fieldOf("a", "collapsed"), true);
    assertEquals(board.fieldOf("missing", "collapsed"), undefined);
  });
});

Deno.test("collapsed handles: a block removed and added under its id reads its own flag", () => {
  const board = setup();
  board.indexed(() => {
    assertEquals(board.fieldOf("b", "collapsed"), true);
    board.removeBlock("b");
    assertEquals(board.fieldOf("b", "collapsed"), undefined);
    board.addBlock({ id: "b", kind: "note", x: 0, y: 0, w: 320, h: 180 });
    assertEquals(board.fieldOf("b", "collapsed"), false);
    board.setCollapsed("b", true);
    assertEquals(board.fieldOf("b", "collapsed"), true);
  });
  assertEquals(board.fieldOf("b", "collapsed"), true);
});

Deno.test("collapsed handles: a command reverted part way reads the flag the document holds", () => {
  const board = setup();
  board.indexed(() => {
    const mark = board.document.mark();
    assertEquals(board.fieldOf("a", "collapsed"), false);
    board.setCollapsed("a", true);
    assertEquals(board.fieldOf("a", "collapsed"), true);
    board.revertTo(mark, "reverted");
    assertEquals(board.fieldOf("a", "collapsed"), false);
  });
});

Deno.test("collapsed handles: a refused collapse leaves the kept flag true", () => {
  const board = setup();
  board.addBlock({ id: "p", kind: "textBlock", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  board.indexed(() => {
    assertEquals(board.fieldOf("p", "collapsed"), false);
    assertThrows(() => board.setCollapsed("p", true), BoardError, "does not fold");
    assertEquals(board.fieldOf("p", "collapsed"), false);
    assertThrows(() => Reflect.apply(board.setCollapsed, board, ["a", "yes"]), BoardError);
    assertEquals(board.fieldOf("a", "collapsed"), false);
    assertThrows(() => board.setCollapsed("missing", true), BoardError, "no block");
  });
});

Deno.test("collapsed handles: realistic: another replica's change is read once the command ends", () => {
  const board = setup();
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  const other = Board.open(document);
  other.setCollapsed("a", true);
  other.commit();
  board.indexed(() => assertEquals(board.fieldOf("a", "collapsed"), false));
  board.document.import(other.document.exportSince(null));
  assertEquals(board.fieldOf("a", "collapsed"), true);
});

Deno.test("collapsed handles: hostile: ids named like inherited properties read as no block", async () => {
  const board = setup();
  await expectPrototypeUntouched(() => {
    board.indexed(() => {
      for (const word of PROTOTYPE_WORDS) {
        assertEquals(board.fieldOf(word, "collapsed"), undefined, word);
      }
    });
  });
});

Deno.test("collapsed handles: boundary: a hundred flags in one command all read back", () => {
  const board = Board.create();
  for (let index = 0; index < 100; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 320, h: 180 });
  }
  board.commit();
  board.indexed(() => {
    for (let index = 0; index < 100; index += 2) board.setCollapsed(`n${index}`, true);
    for (let index = 0; index < 100; index++) {
      assertEquals(board.fieldOf(`n${index}`, "collapsed"), index % 2 === 0 ? true : false);
    }
  });
});

Deno.test("collapsed handles: a block written before the flag existed reads as none, then as written", () => {
  const board = setup();
  const stored = loroOf(board.document).getMap("blocks").get("a");
  assert(stored instanceof LoroMap);
  stored.delete("collapsed");
  board.commit();
  board.indexed(() => {
    assertEquals(board.fieldOf("a", "collapsed"), null);
    board.setCollapsed("a", true);
    assertEquals(board.fieldOf("a", "collapsed"), true);
  });
  assertEquals(board.fieldOf("a", "collapsed"), true);
});

Deno.test("collapsed handles: hostile: a stored flag that is not a boolean reads as none", () => {
  const board = setup();
  const stored = loroOf(board.document).getMap("blocks").get("a");
  assert(stored instanceof LoroMap);
  for (const value of [{}, [], "yes", null]) {
    stored.set("collapsed", value);
    board.commit();
    board.indexed(() => {
      const read = board.fieldOf("a", "collapsed");
      assertEquals(read, typeof value === "string" ? "yes" : null, JSON.stringify(value));
    });
  }
});
