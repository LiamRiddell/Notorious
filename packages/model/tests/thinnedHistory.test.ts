import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  CrdtError,
  type CrdtVersion,
  type HistoryBlock,
  type HistoryChange,
  type HistoryConnector,
  readArchivedBlock,
} from "../module.ts";
import { comparePeerIds, versionRecord, versionVectorOf } from "../src/crdt.ts";

const note = (id: string, text = "") => ({
  id,
  kind: "note" as const,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  text,
});

/**
 * Every change a reader over `bytes` reports, its root change first when it has one.
 */
function readAll(bytes: Uint8Array, slice = 1_000): HistoryChange[] {
  const reader = BoardHistoryReader.open(bytes);
  const changes: HistoryChange[] = [];
  const root = reader.rootChange();
  if (root !== null) changes.push(root);
  while (!reader.done) changes.push(...reader.read(slice));
  reader.free();
  return changes;
}

/**
 * The version after a run of changes, as the archive works it out.
 */
function versionAfter(changes: readonly HistoryChange[]): CrdtVersion {
  const version: Record<string, number> = {};
  for (const change of changes) {
    const end = change.counter + change.length;
    if (end > (version[change.peer] ?? 0)) version[change.peer] = end;
  }
  return version;
}

/**
 * True when `version` holds every operation of `change`.
 */
function holds(version: CrdtVersion, change: HistoryChange): boolean {
  return change.counter + change.length <= (version[change.peer] ?? 0);
}

/**
 * The board a run of changes leaves, as plain data.
 */
interface Folded {
  readonly blocks: Map<string, HistoryBlock>;
  readonly texts: Map<string, string>;
  readonly connectors: Map<string, HistoryConnector>;
}

function fold(changes: readonly HistoryChange[]): Folded {
  const folded: Folded = { blocks: new Map(), texts: new Map(), connectors: new Map() };
  for (const change of changes) {
    for (const [id, block] of change.blocks) {
      if (block === null) folded.blocks.delete(id);
      else folded.blocks.set(id, block);
    }
    for (const [id, body] of change.texts) folded.texts.set(id, body);
    for (const [id, connector] of change.connectors) {
      if (connector === null) folded.connectors.delete(id);
      else folded.connectors.set(id, connector);
    }
  }
  // A text is kept only while its block is.
  for (const id of folded.texts.keys()) if (!folded.blocks.has(id)) folded.texts.delete(id);
  return folded;
}

/**
 * A board with a dozen changes: blocks added, moved, typed in, styled, joined and removed.
 */
function busyBoard(): Board {
  const board = Board.create();
  for (let i = 0; i < 4; i++) {
    board.addBlock(note(`n${i}`, `text ${i}`));
    board.commit(`add ${i}`);
  }
  board.addConnector("c1", "n0", "n1", "then");
  board.commit("join");
  board.moveBlock("n0", 50, 60);
  board.commit("move n0");
  board.insertText("n1", 0, "more ");
  board.commit("type n1");
  board.setStyle("n2", { fill: "pink" });
  board.commit("style n2");
  board.removeBlock("n3");
  board.commit("remove n3");
  board.addBlock(note("n4", "late"));
  board.commit("add 4");
  return board;
}

Deno.test("thinned history: the changes after the cut read the same as in the whole history", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  for (const cut of [1, 3, 6, whole.length - 1]) {
    const thinned = readAll(
      board.document.exportThinnedSnapshot(versionAfter(whole.slice(0, cut))),
    );
    const [root, ...after] = thinned;
    assert(root !== undefined);
    assertEquals(root.length, 0, "the root change names no operations");
    assertEquals(after, whole.slice(cut), `the changes after cut ${cut}`);
    // The root change is the board at the cut.
    assertEquals(fold([root]), fold(whole.slice(0, cut)), `the board at cut ${cut}`);
    assertEquals(fold(thinned), fold(whole), `the final board after cut ${cut}`);
  }
});

Deno.test("thinned history: the reader names its start, and a whole history starts empty", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const cut = versionAfter(whole.slice(0, 5));
  const reader = BoardHistoryReader.open(board.document.exportThinnedSnapshot(cut));
  assertEquals(reader.start, cut);
  assertEquals(reader.total, whole.length - 5);
  reader.free();
  const full = BoardHistoryReader.open(board.document.exportSnapshot());
  assertEquals(full.start, {});
  assertEquals(full.rootChange(), null);
  full.free();
  assertEquals(board.document.historyStart(), {});
  const opened = CrdtDocument.create();
  opened.import(board.document.exportThinnedSnapshot(cut));
  assertEquals(opened.historyStart(), cut);
});

Deno.test("thinned history: the root change is timed at the latest change the cut holds", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const root = readAll(board.document.exportThinnedSnapshot(versionAfter(whole.slice(0, 4))))[0];
  assertEquals(root?.time, whole[3]?.time);
  assertEquals(root?.message, null);
  assertEquals(root?.texts.get("n1"), "text 1", "every text the cut holds comes with it");
});

Deno.test("thinned history: reading in slices, and the root change between reads, change nothing", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const bytes = board.document.exportThinnedSnapshot(versionAfter(whole.slice(0, 2)));
  assertEquals(readAll(bytes, 1), readAll(bytes));
  const reader = BoardHistoryReader.open(bytes);
  const first = reader.read(3);
  const root = reader.rootChange();
  const rest: HistoryChange[] = [];
  while (!reader.done) rest.push(...reader.read(2));
  reader.free();
  assertEquals([root, ...first, ...rest], readAll(bytes));
});

Deno.test("thinned history: concurrent writers after the cut merge to the board's own state", () => {
  const first = busyBoard();
  const secondDocument = CrdtDocument.create();
  secondDocument.import(first.document.exportSnapshot());
  const second = Board.open(secondDocument);
  const base = readAll(first.document.exportSnapshot()).length;
  for (let i = 0; i < 10; i++) {
    first.moveBlock("n0", i, i);
    first.commit(`first ${i}`);
    second.insertText("n1", 0, `${i}`);
    if (i === 0) second.removeConnector("c1");
    second.commit(`second ${i}`);
    if (i % 3 === 0) {
      first.document.import(second.document.exportSince(null));
      second.document.import(first.document.exportSince(null));
    }
  }
  first.document.import(second.document.exportSince(null));
  const whole = readAll(first.document.exportSnapshot());
  const version = versionAfter(whole.slice(0, base + 4));
  const bytes = first.document.exportThinnedSnapshot(version);
  const reader = BoardHistoryReader.open(bytes);
  const start = reader.start;
  reader.free();
  // Loro may keep more history than a cut asks for, never less: the start holds no more of any
  // writer than the cut does, and the reader reads every change the start does not hold.
  assert(Object.entries(start).every(([peer, count]) => count <= (version[peer] ?? 0)));
  const thinned = readAll(bytes);
  assertEquals(thinned.slice(1), whole.filter((change) => !holds(start, change)));
  assertEquals(fold(thinned), fold(whole));
  assertEquals(fold(thinned).texts.get("n1"), first.block("n1")?.text);
  assertEquals(fold(thinned).connectors.has("c1"), false);
});

Deno.test("thinned history: a board thinned twice reads from its later cut", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const once = CrdtDocument.create();
  once.import(board.document.exportThinnedSnapshot(versionAfter(whole.slice(0, 3))));
  const later = versionAfter(whole.slice(0, 7));
  const twice = readAll(once.exportThinnedSnapshot(later));
  assertEquals(twice.slice(1), whole.slice(7));
  assertEquals(fold(twice), fold(whole));
});

Deno.test("thinned history: two devices thin the same changes into the same bytes", () => {
  const first = busyBoard();
  const copy = CrdtDocument.create();
  // The second device takes the same changes in one update, not change by change.
  copy.import(first.document.exportSince(null));
  const cut = versionAfter(readAll(first.document.exportSnapshot()).slice(0, 6));
  assertEquals(copy.exportThinnedSnapshot(cut), first.document.exportThinnedSnapshot(cut));
});

Deno.test("thinned history: a version the board does not hold is refused by name", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const peer = whole[0]?.peer ?? "1";
  const held = versionAfter(whole);
  const refused: CrdtVersion[] = [
    { [peer]: (held[peer] ?? 0) + 1 },
    { "18446744073709551616": 1 },
    { "-1": 1 },
    { [peer]: -1 },
    { [peer]: Number.NaN },
    { [peer]: 1.5 },
    { "not a peer": 1 },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
  ];
  for (const version of refused) {
    const error = assertThrows(() => board.document.exportThinnedSnapshot(version), CrdtError);
    assertEquals(error.problem, "unknown_version", JSON.stringify(version));
  }
  // A board already thinned refuses a version before its cut, rather than reading it wrong.
  const thinned = CrdtDocument.create();
  thinned.import(board.document.exportThinnedSnapshot(versionAfter(whole.slice(0, 6))));
  const early = assertThrows(
    () => thinned.exportThinnedSnapshot(versionAfter(whole.slice(0, 2))),
    CrdtError,
  );
  assertEquals(early.problem, "unknown_version");
  assertEquals(Object.getOwnPropertyNames(Object.prototype).includes("polluted"), false);
});

Deno.test("thinned history: the empty version and the whole version are both cuts", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const all = readAll(board.document.exportThinnedSnapshot(versionAfter(whole)));
  assertEquals(all.length, 1, "a cut at the end leaves only the root change");
  assertEquals(fold(all), fold(whole));
  // A cut at the empty version keeps everything; Loro gives back a whole history.
  const none = readAll(board.document.exportThinnedSnapshot({}));
  assertEquals(fold(none), fold(whole));
});

Deno.test("thinned history: a reader used after it is freed refuses", () => {
  const board = busyBoard();
  const whole = readAll(board.document.exportSnapshot());
  const reader = BoardHistoryReader.open(
    board.document.exportThinnedSnapshot(versionAfter(whole.slice(0, 3))),
  );
  reader.free();
  reader.free();
  assertThrows(() => reader.read(1), Error, "freed");
  assertThrows(() => reader.rootChange(), Error, "freed");
});

Deno.test("archived block: read as the board reads it", () => {
  const fields = {
    kind: "note",
    x: 1,
    y: 2,
    w: 30,
    h: 40,
    title: "Plan",
    parent: null,
    collapsed: false,
    style: { fill: "pink" },
  };
  // A piece written before stacking keys names none, and the block reads with an empty one.
  assertEquals(readArchivedBlock("a", fields), {
    id: "a",
    kind: "note",
    x: 1,
    y: 2,
    w: 30,
    h: 40,
    title: "Plan",
    parent: null,
    collapsed: false,
    style: { fill: "pink" },
    z: "",
    locked: false,
    lockedBy: null,
  });
});

Deno.test("archived block: its stacking key is kept, and a malformed one reads as empty", () => {
  const fields = {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  assertEquals(readArchivedBlock("a", { ...fields, z: "V1" })?.z, "V1");
  assertEquals(readArchivedBlock("a", fields)?.z, "");
  for (const z of ["", "a b", "x".repeat(65), "__proto__", "V́", "<b>"]) {
    assertEquals(readArchivedBlock("a", { ...fields, z })?.z, "", JSON.stringify(z));
  }
});

Deno.test("archived block: unknown kinds, odd ids and bad fields", () => {
  const fields = {
    kind: "note",
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  assertEquals(readArchivedBlock("a", { ...fields, kind: "hologram" }), null);
  for (const id of ["", "has space", "x".repeat(65)]) {
    assertEquals(readArchivedBlock(id, fields), null, id);
  }
  // A size the board would not hold falls back as on the board, rather than refusing the block.
  assertEquals(readArchivedBlock("a", { ...fields, w: -5 })?.w, 1);
  // Style fields that are not style fields, prototype words among them, are left out.
  const hostile: Record<string, unknown> = { fill: "pink" };
  for (const word of PROTOTYPE_WORDS) hostile[word] = "red";
  assertEquals(readArchivedBlock("a", { ...fields, style: hostile })?.style, { fill: "pink" });
  // A style field the kind does not take is dropped by the kind, as the board drops it.
  const read = readArchivedBlock("a", { ...fields, style: { fill: 12 } });
  assertEquals(read?.style, {});
});

Deno.test("versions: a Loro version and a plain one convert both ways, writers in order", () => {
  const plain = { "10": 3, "9": 4, "18446744073709551615": 1 };
  const vector = present(versionVectorOf(plain));
  assertEquals(versionRecord(vector), plain);
  assertEquals(Object.keys(versionRecord(vector)), ["9", "10", "18446744073709551615"]);
  // A writer with none is left out.
  assertEquals(versionRecord(present(versionVectorOf({ "1": 0, "2": 5 }))), { "2": 5 });
  assertEquals(versionRecord(present(versionVectorOf({}))), {});
});

Deno.test("versions: a plain version that is not one is refused as null", () => {
  const refused: CrdtVersion[] = [
    { "-1": 1 },
    { "01": 1 },
    { "1.5": 1 },
    { "": 1 },
    { "1": -1 },
    { "1": 0.5 },
    { "1": Number.NaN },
    { "1": Number.POSITIVE_INFINITY },
    { "1": Number.MAX_SAFE_INTEGER + 2 },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
  ];
  for (const version of refused) {
    assertEquals(versionVectorOf(version), null, JSON.stringify(version));
  }
});

Deno.test("versions: peer ids order by their numeric value", () => {
  assertEquals(["10", "9", "100", "0", "18446744073709551615"].sort(comparePeerIds), [
    "0",
    "9",
    "10",
    "100",
    "18446744073709551615",
  ]);
  assertEquals(comparePeerIds("7", "7"), 0);
});
