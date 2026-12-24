/**
 * The history reader reports how each block's text was formatted after a change (#3999, ADR-0121):
 * its bold, its links and the other marks, and its bullets, numbers and checklist ticks, as the
 * board read them then. A block pasted out of History is made from what the reader reports, so what
 * it leaves out a person who lost work never gets back. One test takes every field a block may have
 * from the block's own type, so a field added later fails here until the reader reads it or this
 * file says why it does not. Hostile: marks and lines stored badly, ids named like inherited
 * properties, and archived formats that do not fit their text.
 */
import "#sticky-kind";
import "./shapeStandIn.ts";
import "./strokeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap, LoroText } from "loro-crdt";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  type HistoryBlock,
  type HistoryChange,
  readArchivedFormat,
  seededRandom,
} from "../module.ts";
import type { Block, TextFormat } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";

const SITE = "https://example.com/anna";

/**
 * Every change a reader over `bytes` reports, its root change first when it has one.
 */
function readAll(bytes: Uint8Array): HistoryChange[] {
  const reader = BoardHistoryReader.open(bytes);
  const changes: HistoryChange[] = [];
  const root = reader.rootChange();
  if (root !== null) changes.push(root);
  while (!reader.done) changes.push(...reader.read(7));
  reader.free();
  return changes;
}

/**
 * A block's text and format as the history holds them.
 */
type Written = TextFormat & { readonly text: string };

/**
 * Each block's text and format as the changes up to the last leave them: a change that names a
 * block's text without a format says the text has none.
 */
function written(changes: readonly HistoryChange[]): Map<string, Written | null> {
  const found = new Map<string, Written | null>();
  for (const change of changes) {
    for (const [id, text] of change.texts) found.set(id, { text, ...change.formats?.get(id) });
    for (const [id, block] of change.blocks) if (block === null) found.set(id, null);
  }
  return found;
}

/**
 * A block's text and format as the board reads them now.
 */
function live(board: Board, id: string): Written | null {
  const block = board.block(id);
  if (block === undefined) return null;
  const { text, marks, lines } = block;
  return {
    text,
    ...(marks === undefined ? {} : { marks }),
    ...(lines === undefined ? {} : { lines }),
  };
}

/**
 * A board to work on, with a sticky and a text block that hold the words of a list to do.
 */
function todoBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ring Anna first" });
  board.addBlock({
    id: "t",
    kind: "textBlock",
    x: 0,
    y: 300,
    w: 200,
    h: 100,
    text: "Book the hotel\nCall the bank\nPay the deposit",
  });
  board.commit("words");
  return board;
}

/**
 * Does each of `edits` as a change of its own and checks, after each, that the history read whole
 * ends with what the board holds.
 */
function eachStepRead(
  board: Board,
  edits: Readonly<Record<string, (board: Board) => void>>,
): void {
  for (const [what, edit] of Object.entries(edits)) {
    edit(board);
    board.commit(what);
    const read = written(readAll(board.document.exportSnapshot()));
    for (const id of ["s", "t"]) assertEquals(read.get(id) ?? null, live(board, id), what);
  }
}

Deno.test("history formatting: each change reports the marks and lists as the board reads them", () => {
  const board = todoBoard();
  eachStepRead(board, {
    "bold and a link": (now) => {
      now.markText("s", 0, 15, "bold", true);
      now.markText("s", 5, 9, "link", SITE);
    },
    "a checklist": (now) => now.setList("t", 0, 43, "check"),
    // The first line's tick is a key of the block and no part of its text.
    "the first line ticked": (now) => now.setList("t", 0, 0, "checked"),
    "the last line ticked and indented": (now) => now.setList("t", 40, 40, "checked", 2),
    "words typed before the link": (now) => now.insertText("s", 0, "Now: "),
    "a line taken out of the middle": (now) => now.deleteText("t", 15, 14),
    "the first line a plain one": (now) => now.setList("t", 0, 0, null),
    "bold taken away": (now) => now.markText("s", 0, 20, "bold", null),
    "a sticky turned into a text block": (now) => now.convertBlock("s", "textBlock"),
    "the text block gone": (now) => now.removeBlock("t"),
  });
  assertEquals(live(board, "s")?.marks, [{ from: 10, to: 14, mark: "link", value: SITE }]);
});

Deno.test("history formatting: a list set while another writer made the block a sticky reads as none", () => {
  const board = todoBoard();
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  const other = Board.open(document);
  other.setList("t", 0, 43, "check");
  other.commit("a list by the other writer");
  board.convertBlock("t", "sticky");
  board.commit("a sticky takes no list");
  board.document.import(other.document.exportSince(null));
  const read = written(readAll(board.document.exportSnapshot())).get("t");
  assertEquals(read, live(board, "t"));
  assertEquals(read?.lines, undefined);
});

Deno.test("history formatting: a block deleted long ago is still read with its bold, link and ticks", () => {
  const board = todoBoard();
  board.markText("s", 0, 15, "bold", true);
  board.markText("s", 5, 9, "link", SITE);
  board.setList("t", 0, 43, "check");
  board.setList("t", 15, 15, "checked");
  board.commit("formatted");
  const held = ["s", "t"].map((id) => live(board, id));
  const before = readAll(board.document.exportSnapshot()).length;
  for (const id of ["s", "t"]) board.removeBlock(id);
  board.commit("all deleted");
  const earlier = written(readAll(board.document.exportSnapshot()).slice(0, before));
  assertEquals(["s", "t"].map((id) => earlier.get(id)), held);
  assertEquals(held[1]?.lines?.map((line) => line.list), ["check", "checked", "check"]);
});

Deno.test("history formatting: a block put back plain under its old id has no format of the old one", () => {
  const board = todoBoard();
  board.markText("s", 0, 4, "bold", true);
  board.commit("bold");
  board.removeBlock("s");
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ring Bo" });
  board.commit("replaced in one change");
  assertEquals(written(readAll(board.document.exportSnapshot())).get("s"), { text: "Ring Bo" });
});

Deno.test("history formatting: only a change of a text reports its format, and a plain board reports none", () => {
  const board = todoBoard();
  board.moveBlock("s", 40, 40);
  board.commit("moved while plain");
  assert(readAll(board.document.exportSnapshot()).every((change) => change.formats === undefined));
  board.markText("s", 0, 4, "bold", true);
  board.commit("bold");
  board.moveBlock("s", 80, 80);
  board.commit("moved while bold");
  const [bold, moved] = readAll(board.document.exportSnapshot()).slice(-2);
  assertEquals([...bold?.formats?.keys() ?? []], ["s"]);
  assertEquals([moved?.texts.size, moved?.formats], [0, undefined], "a move copies no text");
});

Deno.test("history formatting: a thinned board reads the formats at its cut and every change after it", () => {
  const board = todoBoard();
  board.markText("s", 5, 9, "link", SITE);
  board.setList("t", 0, 43, "check");
  board.commit("before the cut");
  const atCut = ["s", "t"].map((id) => live(board, id));
  const cut: Record<string, number> = {};
  for (const change of readAll(board.document.exportSnapshot())) {
    cut[change.peer] = Math.max(cut[change.peer] ?? 0, change.counter + change.length);
  }
  board.setList("t", 0, 0, "checked");
  board.commit("the first line ticked after the cut");
  board.markText("s", 0, 4, "bold", true);
  board.commit("bold after the cut");
  board.setList("t", 20, 20, null);
  board.commit("a line plain after the cut");
  const whole = CrdtDocument.create();
  whole.import(board.document.exportSnapshot());
  const changes = readAll(whole.exportThinnedSnapshot(cut));
  const root = written(changes.slice(0, 1));
  assertEquals(["s", "t"].map((id) => root.get(id)), atCut);
  const last = written(changes);
  for (const id of ["s", "t"]) assertEquals(last.get(id), live(board, id), id);
});

Deno.test("history formatting: random typing, marking and listing by two writers reads as the board does", () => {
  // Two replicas edit the same two texts apart, taking in each other's changes every eighth step.
  const random = seededRandom(23);
  const one = todoBoard();
  const document = CrdtDocument.create();
  document.import(one.document.exportSnapshot());
  const other = Board.open(document);
  const LISTS = ["bullet", "ordered", "check", "checked", null] as const;
  for (let step = 0; step < 240; step++) {
    const board = step % 2 === 0 ? one : other;
    const id = random() < 0.5 ? "s" : "t";
    const length = board.textLength(id);
    const from = Math.floor(random() * length);
    const to = from + Math.floor(random() * (length - from));
    const roll = random();
    if (roll < 0.3) board.insertText(id, from, random() < 0.3 ? "\n" : "word ");
    else if (roll < 0.45) board.deleteText(id, from, Math.min(3, length - from));
    else if (roll < 0.6 && from < to) board.markText(id, from, to, "bold", true);
    else if (roll < 0.7 && from < to) board.markText(id, from, to, "bold", null);
    else if (roll < 0.8 && from < to) board.markText(id, from, to, "link", SITE);
    else if (id === "t") {
      board.setList("t", from, to, LISTS[Math.floor(random() * LISTS.length)] ?? null);
    }
    board.commit(`step ${step}`);
    if (step % 8 !== 0) continue;
    one.document.import(other.document.exportSince(null));
    other.document.import(one.document.exportSince(null));
  }
  one.document.import(other.document.exportSince(null));
  const read = written(readAll(one.document.exportSnapshot()));
  for (const id of ["s", "t"]) assertEquals(read.get(id), live(one, id), id);
  assert((live(one, "s")?.marks?.length ?? 0) > 1 && (live(one, "t")?.lines?.length ?? 0) > 1);
});

/**
 * Every field a block may have, and whether the history reads it with the block's fields, with its
 * text, or not at all and why. The type names each field once, so a new one does not compile until
 * it is placed here.
 */
const FIELDS: Readonly<
  Record<keyof Block, "block" | "text" | "never copied" | "held back" | "no block of ours">
> = {
  id: "block",
  kind: "block",
  x: "block",
  y: "block",
  w: "block",
  h: "block",
  z: "block",
  title: "block",
  text: "text",
  marks: "text",
  lines: "text",
  parent: "block",
  collapsed: "block",
  locked: "block",
  lockedBy: "block",
  style: "block",
  target: "block",
  preset: "block",
  contentHidden: "block",
  clip: "block",
  frameOrder: "block",
  rotation: "block",
  flipX: "block",
  flipY: "block",
  href: "block",
  points: "block",
  image: "block",
  tags: "block",
  layer: "block",
  folded: "block",
  reactions: "block",
  // Who made and last changed a block, and its votes, are never copied, so a frame leaves them out.
  author: "never copied",
  created: "never copied",
  edited: "never copied",
  votes: "never copied",
  // Tables and documents are held back, and nobody has a block that holds either.
  content: "held back",
  table: "held back",
  // A block of a later version's kind reads as no block, as `HistoryChange` says.
  foreign: "no block of ours",
};

/**
 * Blocks that hold, between them, every field the history reads.
 */
function everyField(): Board {
  const board = Board.create();
  board.setTag({ id: "risk", name: "Risk", color: "red" });
  board.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  // One block of each kind of this package's, with the fields only it takes.
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 2000, h: 2000, title: "Trip" });
  board.setFrameOptions("f", { preset: "a4", contentHidden: true, clip: true });
  board.setFrameOrder("f", "V1");
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 9, h: 9, parent: "f", text: "Anna" });
  board.setBlockTag("s", "risk", true);
  board.setBlockLayer("s", "notes");
  board.setHref("s", SITE);
  board.setReaction("s", "\u{1F44D}", { kind: "person", name: "Ana" }, true);
  board.addBlock({ id: "t", kind: "textBlock", x: 0, y: 0, w: 9, h: 9, text: "Anna\nBo" });
  board.markText("t", 0, 4, "bold", true);
  board.setList("t", 0, 7, "checked");
  board.rotateBlock("t", 45);
  const target = "01JB8Q00000000000000000TGT";
  board.addBlock({ id: "l", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target });
  board.addBlock({ id: "p", kind: "shape", x: 0, y: 0, w: 90, h: 90, text: "Go" });
  board.addBlock({ id: "q", kind: "stroke", x: 0, y: 0, w: 9, h: 9, points: [0, 0, 1, 9, 9, 1] });
  board.addConnector("c", "p", "s");
  board.flipBlock("p", { flipX: true, flipY: true });
  board.setFolded("p", true);
  board.commit("everything");
  return board;
}

Deno.test("history formatting: every field a block has is read as the board reads it, or named here", () => {
  const board = everyField();
  const changes = readAll(board.document.exportSnapshot());
  const blocks = new Map<string, HistoryBlock | null>(changes.flatMap((each) => [...each.blocks]));
  const words = written(changes);
  const seen = new Set<string>();
  for (const [id, block] of board.blocks()) {
    const read = { ...present(blocks.get(id), id), ...present(words.get(id), id) };
    for (const [field, value] of Object.entries(block)) {
      const place = Object.entries(FIELDS).find(([name]) => name === field)?.[1];
      if (place !== "block" && place !== "text") continue;
      assertEquals(Reflect.get(read, field), value, `${id}'s ${field}`);
      seen.add(field);
    }
  }
  const unread = Object.entries(FIELDS).flatMap(([field, place]) =>
    (place === "block" || place === "text") && !seen.has(field) ? [field] : []
  );
  // No kind of this package's shows a picture; the scenarios of History copy one out of it.
  assertEquals(unread, ["image"]);
});

Deno.test("history formatting: marks and lines stored badly read as the board reads them, as none", async () => {
  await expectPrototypeUntouched(() => {
    const board = todoBoard();
    // Another program may name a mark anything; ours has to be told it may write these.
    loroOf(board.document).configDefaultTextStyle({ expand: "none" });
    const blocks = loroOf(board.document).getMap("blocks");
    const text = present(blocks.get("t"), "t");
    assert(text instanceof LoroMap);
    const body = text.get("text");
    assert(body instanceof LoroText);
    for (const word of PROTOTYPE_WORDS) body.mark({ start: 0, end: 4 }, word, true);
    body.mark({ start: 0, end: 4 }, "link", "javascript:alert(1)");
    body.mark({ start: 5, end: 8 }, "bold", "yes");
    body.mark({ start: 9, end: 14 }, "bold", true);
    body.mark({ start: 14, end: 15 }, "list", "__proto__");
    text.set("richText", true);
    text.set("firstList", "nonsense");
    text.set("firstIndent", -4);
    board.commit("stored by hand");
    const read = written(readAll(board.document.exportSnapshot())).get("t");
    assertEquals(read, live(board, "t"));
    assertEquals(read?.marks, [{ from: 9, to: 14, mark: "bold" }]);
    assertEquals(read?.lines, undefined);
  });
});

Deno.test("readArchivedFormat: a format reads back whole, and one its text or kind cannot hold as none", async () => {
  const text = "Anna\nBo";
  const marks = [{ from: 0, to: 4, mark: "bold" }, {
    from: 0,
    to: 4,
    mark: "link",
    value: SITE,
  }] as const;
  const lines = [{ line: 0, list: "checked" }, { line: 1, list: "check", indent: 2 }] as const;
  const whole = { marks, lines };
  assertEquals(readArchivedFormat("textBlock", text, whole), whole);
  assertEquals(readArchivedFormat("sticky", text, whole), { marks }, "a sticky takes no lists");
  assertEquals(readArchivedFormat("textBlock", text, {}), {});
  // A kind that takes no format, then a mark or a line the board itself would refuse.
  await expectPrototypeUntouched(() => {
    for (const kind of ["note", undefined, null, ...PROTOTYPE_WORDS]) {
      assertEquals(readArchivedFormat(kind, text, whole), {}, String(kind));
    }
    const hostile: unknown[] = [
      { marks: [{ from: 0, to: 99, mark: "bold" }] },
      { marks: [{ from: 0, to: 4, mark: "link", value: "javascript:alert(1)" }] },
      { marks: [{ from: 0, to: 4, mark: "__proto__" }] },
      { marks: [{ from: 3, to: 1, mark: "bold" }] },
      { lines: [{ line: 2, list: "check" }] },
      { lines: [{ line: 0, list: "check" }, { line: 0, list: "checked" }] },
      { lines: [{ line: 0, list: "check", indent: 9 }] },
    ];
    for (const format of hostile) {
      const read = Reflect.apply(readArchivedFormat, null, ["textBlock", text, format]);
      assertEquals(read, {}, JSON.stringify(format));
    }
  });
});
