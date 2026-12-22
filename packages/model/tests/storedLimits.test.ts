/**
 * @module
 * A stored block is read inside the limits every write keeps to (#810): a coordinate past a
 * billion, a side past a million, a title past 500 characters or a text past a million, which
 * only a hostile document or two replicas merging can store, is read at its limit, a text cut on
 * a whole character. Read as stored, one such block made the page refuse the whole board. What is
 * stored is never rewritten by a read, and the next edit writes a value in range. A connector
 * label past 500 characters, which only a hostile document stores, is read cut the same way
 * (#837).
 */
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { check } from "@notorious/validation";
import { BLOCK_VIEW, CONNECTOR_VIEW } from "@notorious/protocol";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { cutWhole } from "../src/textCut.ts";
import { readBlock } from "../src/board.ts";
import { readLabel } from "../src/boardConnectors.ts";
import { withinLimits } from "../src/blockReadParts.ts";
import { loroOf } from "../src/crdt.ts";
import { Board, CrdtDocument, MAX_COORDINATE, MAX_SIZE, MAX_TEXT, MAX_TITLE } from "../module.ts";

const IN_RANGE = { x: 10, y: -20, w: 320, h: 200, title: "Plan", text: "Line one" };

/**
 * A board with notes "good" and "odd", the odd one's stored `field` then set to `value` past
 * every check, as a hostile document would hold it.
 */
function hostileBoard(field: string, value: unknown): Board {
  const board = Board.create();
  for (const id of ["good", "odd"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 320, h: 200 });
  }
  board.commit();
  const stored = loroOf(board.document).getMap("blocks").get("odd");
  assert(stored instanceof LoroMap);
  stored.set(field, value);
  board.commit();
  return board;
}

Deno.test("stored limits: values in range are read as they are", () => {
  assertEquals(withinLimits(IN_RANGE), IN_RANGE);
  const edges = {
    x: MAX_COORDINATE,
    y: -MAX_COORDINATE,
    w: 1,
    h: MAX_SIZE,
    title: "t".repeat(MAX_TITLE),
    text: "",
  };
  assertEquals(withinLimits(edges), edges);
  assertEquals(Object.is(withinLimits({ ...IN_RANGE, x: -0 }).x, -0), true, "-0 is kept");
});

Deno.test("stored limits: values past a limit are read at it", () => {
  assertEquals(withinLimits({ ...IN_RANGE, x: 5e9, y: -2e9, w: 2e6, h: 1e300 }), {
    ...IN_RANGE,
    x: MAX_COORDINATE,
    y: -MAX_COORDINATE,
    w: MAX_SIZE,
    h: MAX_SIZE,
  });
  assertEquals(withinLimits({ ...IN_RANGE, w: 0.5, h: -Number.MAX_VALUE }).w, 1);
  for (const edge of NUMERIC_EDGES.filter(Number.isFinite)) {
    const read = withinLimits({ ...IN_RANGE, x: edge, w: edge });
    assert(Math.abs(read.x) <= MAX_COORDINATE && read.w >= 1 && read.w <= MAX_SIZE, String(edge));
  }
});

Deno.test("stored limits: text is cut on a whole character", () => {
  assertEquals(cutWhole("abc", 3), "abc");
  assertEquals(cutWhole("abcd", 3), "abc");
  assertEquals(cutWhole("", 0), "");
  // An emoji is two units: a cut between them drops the whole emoji.
  assertEquals(cutWhole("ab\u{1F600}", 3), "ab");
  assertEquals(cutWhole("ab\u{1F600}", 4), "ab\u{1F600}");
  assertEquals(cutWhole("\u{1F600}\u{1F600}", 3), "\u{1F600}");
  assert(cutWhole("x".repeat(MAX_TITLE - 1) + "\u{1F600}", MAX_TITLE).isWellFormed());
  assertEquals(
    withinLimits({ ...IN_RANGE, title: "t".repeat(MAX_TITLE + 1) }).title.length,
    MAX_TITLE,
  );
});

for (
  const [field, value] of [
    ["x", 5e9],
    ["y", -2e9],
    ["w", 2e6],
    ["h", 1e300],
    ["title", "t".repeat(MAX_TITLE + 1)],
  ] satisfies [string, unknown][]
) {
  Deno.test(`stored limits: a stored ${field} past its limit reads as a block the page takes`, () => {
    const board = hostileBoard(field, value);
    const odd = board.block("odd");
    assert(odd !== undefined, "the block is kept");
    assert(check(BLOCK_VIEW, odd).ok, "the page reads it");
    assertEquals(board.blocks().size, 2);
    // The read rewrote nothing: the stored value is still there for a person to repair.
    const stored = loroOf(board.document).getMap("blocks").get("odd");
    assert(stored instanceof LoroMap);
    assertEquals(stored.get(field), value);
  });
}

Deno.test("stored limits: a block with no box in boxes is at the origin, whatever its own map holds", () => {
  const board = hostileBoard("x", 5e9);
  // `boxes` is the only place a box is kept (ADR-0414 section 1); the block's own map is not read.
  loroOf(board.document).getMap("boxes").delete("odd");
  loroOf(board.document).getMap("boxes").delete("odd.s");
  const odd = board.block("odd");
  assertEquals([odd?.x, odd?.y, odd?.w, odd?.h], [0, 0, 1, 1]);
  // The next move writes the box where it belongs.
  board.moveBlock("odd", 10, 10);
  assertEquals(board.block("odd")?.x, 10);
});

Deno.test("stored limits: two replicas each within the text limit merge to a text the page takes", () => {
  const first = Board.create();
  first.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 200 });
  first.commit();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  // Two devices, offline, each typing within the million character limit.
  first.insertText("n1", 0, "a".repeat(600_000));
  second.insertText("n1", 0, "b".repeat(600_000));
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  const merged = first.block("n1");
  assert(merged !== undefined);
  assertEquals(merged.text.length, MAX_TEXT);
  assert(check(BLOCK_VIEW, merged).ok);
  // Every character is still stored; deleting brings the rest back into view.
  first.deleteText("n1", 0, 300_000);
  assertEquals(first.block("n1")?.text.length, 900_000);
});

Deno.test("stored limits: hostile stored values never reach an inherited property", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const read = readBlock(word, {
        kind: "note",
        x: 5e9,
        y: 0,
        w: 2e6,
        h: 1,
        title: word,
        text: word,
      });
      assert(read !== undefined);
      assertEquals([read.id, read.x, read.w, read.title], [word, MAX_COORDINATE, MAX_SIZE, word]);
    }
  });
});

Deno.test("stored limits: a connector label is read within its limit", () => {
  assertEquals(readLabel("then"), "then");
  assertEquals(readLabel(""), "");
  assertEquals(readLabel("l".repeat(MAX_TITLE)), "l".repeat(MAX_TITLE));
  assertEquals(readLabel("l".repeat(MAX_TITLE + 1)), "l".repeat(MAX_TITLE));
  // A cut between the two halves of an emoji drops the whole emoji.
  assertEquals(readLabel("l".repeat(MAX_TITLE - 1) + "\u{1F600}"), "l".repeat(MAX_TITLE - 1));
});

Deno.test("stored limits: hostile: a stored label of any value or text reads as a label the page takes", () => {
  for (const value of VALUE_EDGES) {
    const label = readLabel(value);
    assertEquals(label, typeof value === "string" ? value : "");
  }
  for (const value of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const label = readLabel(value);
    assert(label.length <= MAX_TITLE && value.startsWith(label), JSON.stringify(value));
  }
});

Deno.test("stored limits: a stored connector label past its limit reads as a connector the page takes", () => {
  const board = Board.create();
  for (const id of ["a", "b"]) board.addBlock({ id, kind: "note", x: 0, y: 0, w: 320, h: 200 });
  board.addConnector("c", "a", "b", "then");
  board.commit();
  const stored = loroOf(board.document).getMap("connectors").get("c");
  assert(stored instanceof LoroMap);
  const label = "l".repeat(MAX_TITLE * 2);
  stored.set("label", label);
  board.commit();
  const connector = board.connector("c");
  assert(connector !== undefined, "the connector is kept");
  assertEquals(connector.label.length, MAX_TITLE);
  assert(check(CONNECTOR_VIEW, connector).ok, "the page reads it");
  assertEquals(board.connectors().get("c")?.label, connector.label);
  // The read rewrote nothing.
  assertEquals(stored.get("label"), label);
});
