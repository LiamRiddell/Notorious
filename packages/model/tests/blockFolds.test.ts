/**
 * @module
 * Tests of the fold records (#1519, ADR-0344): a key and a record read back as written, a key or
 * a value this build did not write reads as none, pending folds become one record per direction,
 * a record every card of which a newer one names is deleted, too many records are merged without
 * changing what any card reads, and a stamp is the later of a card's own and its record's.
 * Hostile: ids named like inherited properties, ids that are not ids, a record over a key, a
 * counter past the largest, and a document holding thousands of records.
 */
import { assert, assertEquals } from "@std/assert";
import { LoroDoc, LoroMap } from "loro-crdt";
import type { BlockStamp } from "@notorious/protocol";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  BlockFolds,
  counterOfKey,
  foldKey,
  FOLDS_ROOT,
  MAX_FOLD_IDS_LENGTH,
  MAX_FOLD_RECORDS,
  readFoldRecord,
  withFold,
} from "../src/blockFolds.ts";

/**
 * A block as the folds see it.
 */
interface Folding {
  readonly kind: string;
  readonly collapsed: boolean;
  readonly edited?: BlockStamp;
}

const PEER = "1";
const STAMP: BlockStamp = { kind: "person", name: "Ana", at: 1_700_000_000_000 };

/**
 * A document with a peer id, and the folds over it.
 */
function folds(): { document: LoroDoc; folds: BlockFolds } {
  const document = new LoroDoc();
  document.setPeerId(7n);
  return { document, folds: new BlockFolds(document) };
}

/**
 * Notes that `ids` fold (or unfold) and writes them, treating every card as on the board.
 */
function write(
  target: BlockFolds,
  ids: readonly string[],
  collapsed: boolean,
  stamp: BlockStamp | null = null,
): void {
  for (const id of ids) target.pend(id, collapsed);
  target.flush(stamp, () => true);
}

Deno.test("fold keys: the counter and the peer are padded so keys sort as the records are ordered", () => {
  assertEquals(foldKey(1, "7", 0), "000000000001-00000000000000000007-0");
  assertEquals(counterOfKey(foldKey(41, "7", 1)), 41);
  assert(foldKey(2, "7", 0) > foldKey(1, "99999999999999999999", 3));
  assert(foldKey(1, "8", 0) > foldKey(1, "7", 3));
  assert(foldKey(1, "7", 1) > foldKey(1, "7", 0));
});

Deno.test("fold keys: boundary: a counter below zero or past the largest is clamped", () => {
  assertEquals(counterOfKey(foldKey(-5, PEER, 0)), 0);
  assertEquals(counterOfKey(foldKey(10 ** 15, PEER, 0)), 999_999_999_999);
  assertEquals(counterOfKey(foldKey(2.9, PEER, 0)), 2);
  assertEquals(foldKey(10 ** 15, PEER, 0).length, foldKey(1, PEER, 0).length);
});

Deno.test("fold keys: hostile: a key this build did not write has no counter", () => {
  for (
    const key of [
      "",
      "1-1-0",
      "000000000001-00000000000000000007-4",
      "000000000001-00000000000000000007",
      "00000000000a-00000000000000000007-0",
      "000000000001-00000000000000000007-0 ",
      " 000000000001-00000000000000000007-0",
      "__proto__",
      "constructor",
      "000000000001-00000000000000000007-0\n",
    ]
  ) {
    assertEquals(counterOfKey(key), undefined, JSON.stringify(key));
  }
});

Deno.test("fold records: a record reads back as written, with its cards, its direction and its stamp", () => {
  const key = foldKey(3, PEER, 0);
  const record = readFoldRecord(key, { collapsed: true, ids: "a,b,c", stamp: STAMP });
  assertEquals(record?.counter, 3);
  assertEquals(record?.collapsed, true);
  assertEquals([...(record?.ids ?? [])], ["a", "b", "c"]);
  assertEquals(record?.stamp, STAMP);
  assertEquals(record?.state, { collapsed: true, stamp: STAMP });
  assertEquals(readFoldRecord(key, { collapsed: false, ids: "" })?.ids.size, 0);
});

Deno.test("fold records: a record read again as it was is the same record", () => {
  const key = foldKey(3, PEER, 0);
  const first = readFoldRecord(key, { collapsed: true, ids: "a,b" });
  assert(first !== undefined);
  assert(readFoldRecord(key, { collapsed: true, ids: "a,b" }, first) === first);
  // The same key written over with other ids is another record.
  const over = readFoldRecord(key, { collapsed: true, ids: "a,b,c" }, first);
  assert(over !== first);
  assertEquals(over?.ids.size, 3);
  // The same ids with another direction or another stamp are another record too.
  assert(readFoldRecord(key, { collapsed: false, ids: "a,b" }, first) !== first);
  assert(readFoldRecord(key, { collapsed: true, ids: "a,b", stamp: STAMP }, first) !== first);
});

Deno.test("fold records: hostile: a value that is not a record reads as none", () => {
  // Every value below was written by something that is not this build: each reads as no record.
  const key = foldKey(3, PEER, 0);
  const wrong: unknown[] = [
    undefined,
    null,
    true,
    7,
    "a,b",
    [],
    {},
    { collapsed: "yes", ids: "a" },
    { collapsed: true },
    { ids: "a" },
    { collapsed: true, ids: ["a"] },
    { collapsed: true, ids: 5 },
    { collapsed: true, ids: "a,,b" },
    { collapsed: true, ids: ",a" },
    { collapsed: true, ids: "a," },
    { collapsed: true, ids: "a b" },
    { collapsed: true, ids: "../etc/passwd" },
    { collapsed: true, ids: "<script>alert(1)</script>" },
    { collapsed: true, ids: "a".repeat(65) },
    { collapsed: true, ids: "a\u0000" },
    { collapsed: true, ids: "а" },
    { collapsed: true, ids: "a".repeat(MAX_FOLD_IDS_LENGTH + 1) },
    { collapsed: true, ids: "a", stamp: "Ana" },
    { collapsed: true, ids: "a", stamp: { kind: "robot", name: "x", at: 1 } },
    { collapsed: true, ids: "a", stamp: { kind: "person", name: "x", at: -1 } },
    { collapsed: true, ids: "a", stamp: { kind: "person", name: "x", at: 1.5 } },
  ];
  for (const value of wrong) {
    assertEquals(readFoldRecord(key, value), undefined, JSON.stringify(value));
  }
  assertEquals(readFoldRecord("not a key", { collapsed: true, ids: "a" }), undefined);
});

Deno.test("fold records: a map holding the record reads as the value does", () => {
  const document = new LoroDoc();
  const held = document.getMap(FOLDS_ROOT).setContainer("k", new LoroMap());
  held.set("collapsed", true);
  held.set("ids", "a,b");
  const record = readFoldRecord(foldKey(1, PEER, 0), held);
  assertEquals([...(record?.ids ?? [])], ["a", "b"]);
});

Deno.test("fold records: hostile: ids named like inherited properties are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    const made = folds();
    write(made.folds, words, true);
    for (const word of words) assertEquals(made.folds.stateOf(word)?.collapsed, true, word);
    assertEquals(made.folds.stateOf("not-named"), undefined);
    // A second reader of the same document reads them back the same.
    const reader = new BlockFolds(made.document);
    for (const word of words) assertEquals(reader.stateOf(word)?.collapsed, true, word);
  });
});

Deno.test("block folds: a card no record names reads as none, and the newest record that names it decides", () => {
  const { folds: made } = folds();
  assertEquals(made.stateOf("a"), undefined);
  write(made, ["a", "b"], true);
  assertEquals(made.stateOf("a")?.collapsed, true);
  write(made, ["a"], false);
  assertEquals(made.stateOf("a")?.collapsed, false);
  assertEquals(made.stateOf("b")?.collapsed, true);
  write(made, ["a"], true);
  assertEquals(made.stateOf("a")?.collapsed, true);
});

Deno.test("block folds: pending folds are read before they are written, the last for a card wins, and discard forgets them", () => {
  const { document, folds: made } = folds();
  made.pend("a", true);
  made.pend("b", true);
  made.pend("a", false);
  assert(made.hasPending);
  assertEquals(made.stateOf("a")?.collapsed, false);
  assertEquals(made.stateOf("b")?.collapsed, true);
  made.discard();
  assert(!made.hasPending);
  assertEquals(made.stateOf("b"), undefined);
  assertEquals(document.getMap(FOLDS_ROOT).size, 0);
});

Deno.test("block folds: a command writes one record for the cards it folds and one for those it unfolds", () => {
  const { document, folds: made } = folds();
  write(made, ["a", "b", "c"], true);
  for (const id of ["d", "e"]) made.pend(id, false);
  for (const id of ["f", "g"]) made.pend(id, true);
  made.flush(STAMP, () => true);
  const root = document.getMap(FOLDS_ROOT);
  assertEquals(root.size, 3);
  const [newest, second] = made.records();
  assertEquals(newest?.counter, 2);
  assertEquals(second?.counter, 2);
  assertEquals(new Set([newest?.collapsed, second?.collapsed]), new Set([true, false]));
  assertEquals(newest?.stamp, STAMP);
  assertEquals(made.stateOf("f")?.stamp, STAMP);
  assertEquals(made.stateOf("a")?.stamp, null);
});

Deno.test("block folds: a record every card of which a newer one names is deleted", () => {
  const { document, folds: made } = folds();
  const ids = Array.from({ length: 50 }, (_, index) => `c${index}`);
  for (let round = 0; round < 10; round++) write(made, ids, round % 2 === 0);
  assertEquals(
    document.getMap(FOLDS_ROOT).size,
    1,
    "folding and unfolding the same cards keeps one",
  );
  assertEquals(made.stateOf("c7")?.collapsed, false);
  // A record naming a card the newer one leaves out stays.
  write(made, ["c1", "c2"], true);
  assertEquals(document.getMap(FOLDS_ROOT).size, 2);
  assertEquals(made.stateOf("c1")?.collapsed, true);
  assertEquals(made.stateOf("c3")?.collapsed, false);
});

Deno.test("block folds: a reader of the same document reads the same records", () => {
  const { document, folds: made } = folds();
  write(made, ["a", "b"], true, STAMP);
  write(made, ["b", "c"], false);
  const reader = new BlockFolds(document);
  for (const id of ["a", "b", "c", "d"]) {
    assertEquals(reader.stateOf(id)?.collapsed, made.stateOf(id)?.collapsed, id);
  }
  assertEquals(reader.recordCount, made.recordCount);
  // After a reset the writer reads its own records back from the document.
  made.reset();
  assertEquals(made.stateOf("a")?.stamp, STAMP);
  assertEquals(made.stateOf("c")?.collapsed, false);
});

Deno.test("block folds: more than MAX_FOLD_RECORDS records are merged without changing what any card reads", () => {
  const { document, folds: made } = folds();
  const expected = new Map<string, boolean>();
  // Each round folds or unfolds a different card, so no record shadows another.
  for (let round = 0; round < MAX_FOLD_RECORDS + 5; round++) {
    const collapsed = round % 3 !== 0;
    write(made, [`c${round}`], collapsed);
    expected.set(`c${round}`, collapsed);
    assert(made.recordCount <= MAX_FOLD_RECORDS);
  }
  assert(made.recordCount < MAX_FOLD_RECORDS, "the records were merged");
  assert(document.getMap(FOLDS_ROOT).size < MAX_FOLD_RECORDS);
  for (const [id, collapsed] of expected) assertEquals(made.stateOf(id)?.collapsed, collapsed, id);
  // A reader of the merged document reads the same.
  const reader = new BlockFolds(document);
  for (const [id, collapsed] of expected) {
    assertEquals(reader.stateOf(id)?.collapsed, collapsed, id);
  }
});

Deno.test("block folds: a merge leaves out the cards that are no longer on the board", () => {
  const { folds: made } = folds();
  const gone = new Set(["c3", "c4"]);
  for (let round = 0; round <= MAX_FOLD_RECORDS; round++) {
    made.pend(`c${round}`, true);
    made.flush(null, (id) => !gone.has(id));
  }
  assertEquals(made.stateOf("c3"), undefined);
  assertEquals(made.stateOf("c4"), undefined);
  assertEquals(made.stateOf("c5")?.collapsed, true);
});

Deno.test("block folds: a counter past the largest in the document is met by the next record, not passed", () => {
  const { document, folds: made } = folds();
  document.getMap(FOLDS_ROOT).set(foldKey(999_999_999_999, "9", 0), { collapsed: true, ids: "x" });
  write(made, ["a"], true);
  const [newest] = made.records();
  assertEquals(newest?.counter, 999_999_999_999);
  assertEquals(made.stateOf("a")?.collapsed, true);
  assertEquals(made.stateOf("x")?.collapsed, true);
  assertEquals(made.recordCount, 2, "a record at the largest counter is not shadowed");
  // The same counter is ordered by the peer: this writer's peer (7) sorts before the hostile 9.
  assertEquals(made.records()[0]?.ids.has("x"), true);
});

Deno.test("block folds: hostile: records that do not read are ignored, the others still decide", () => {
  const { document, folds: made } = folds();
  const root = document.getMap(FOLDS_ROOT);
  root.set("junk", { collapsed: true, ids: "a" });
  root.set(foldKey(1, "5", 0), "not a record");
  root.set(foldKey(2, "5", 0), { collapsed: true, ids: "a,../b" });
  root.set(foldKey(3, "5", 0), { collapsed: true, ids: "b" });
  assertEquals(made.recordCount, 1);
  assertEquals(made.stateOf("a"), undefined);
  assertEquals(made.stateOf("b")?.collapsed, true);
  // Writing goes on from the highest counter that reads, not from the junk.
  write(made, ["a"], true);
  assertEquals(made.records()[0]?.counter, 4);
});

Deno.test("block folds: hostile: two thousand records read once and answer by card", () => {
  const { document, folds: made } = folds();
  const root = document.getMap(FOLDS_ROOT);
  for (let index = 1; index <= 2_000; index++) {
    root.set(foldKey(index, "5", 0), { collapsed: index % 2 === 0, ids: `c${index}` });
  }
  assertEquals(made.recordCount, 2_000);
  assertEquals(made.stateOf("c1999")?.collapsed, false);
  assertEquals(made.stateOf("c2000")?.collapsed, true);
  assertEquals(made.stateOf("c2001"), undefined);
});

Deno.test("with fold: a card the folds name reads as they say, but only a kind that folds reads folded", () => {
  const note = { kind: "note", collapsed: false };
  const shape = { kind: "shape", collapsed: false };
  const folded = { collapsed: true, stamp: null };
  assertEquals(withFold(note, folded).collapsed, true);
  assertEquals(withFold(shape, folded).collapsed, false);
  assertEquals(
    withFold({ kind: "note", collapsed: true }, { collapsed: false, stamp: null })
      .collapsed,
    false,
  );
  assert(withFold(note, undefined) === note);
});

Deno.test("with fold: a card's last change is the later of its own and its record's", () => {
  const later = { collapsed: true, stamp: { ...STAMP, at: STAMP.at + 5 } };
  const earlier = { collapsed: true, stamp: { ...STAMP, at: STAMP.at - 5 } };
  const edited = { ...STAMP, name: "Bo" };
  const stamped: Folding = { kind: "note", collapsed: false, edited };
  const bare: Folding = { kind: "note", collapsed: false };
  assertEquals(withFold(stamped, later).edited?.name, "Ana");
  assertEquals(withFold(stamped, earlier).edited?.name, "Bo");
  assertEquals(withFold(bare, later).edited?.name, "Ana");
  assertEquals(withFold(bare, { collapsed: true, stamp: null }).edited, undefined);
});

Deno.test("block folds: a merge sits below the record that triggered it, so a concurrent fold above it is not overruled", () => {
  const first = folds();
  for (let round = 0; round <= MAX_FOLD_RECORDS; round++) write(first.folds, [`c${round}`], true);
  const merged = first.folds.records();
  assert(merged.length <= 2);
  // The records were numbered 1 to 33 and the merge sits at 32, one below the last.
  assertEquals(merged[0]?.counter, MAX_FOLD_RECORDS);
  // A second writer that saw the merge numbers its fold above it and wins for that card.
  const second = new LoroDoc();
  second.setPeerId(3n);
  second.import(first.document.export({ mode: "snapshot" }));
  const later = new BlockFolds(second);
  write(later, ["c1"], false);
  assertEquals(later.stateOf("c1")?.collapsed, false);
  assertEquals(later.stateOf("c2")?.collapsed, true);
});
