/**
 * The history reader reports each of the board's tags and layers a change touched, as it is
 * after the change or null once it is gone (#834): what taking a thread's work back names a tag
 * or a layer by, since the board names both by name and a block stores only their ids. A thinned
 * board's root change reports every tag and layer the board held at its cut. A change that
 * touched none reports neither, and ids named like inherited properties are data.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroDoc } from "loro-crdt";
import type { Layer, Tag } from "@notorious/protocol";
import { Board, BoardHistoryReader, CrdtDocument, type HistoryChange } from "../module.ts";
import { entriesOf } from "../src/boardHistory.ts";
import { readTag } from "../src/boardTags.ts";
import { readLayer } from "../src/boardLayers.ts";

const RISK: Tag = { id: "t1", name: "Risk", color: "red" };
const NOTES: Layer = { id: "l1", name: "Notes", z: "V1", hidden: false, locked: false };

/**
 * Every change a reader over `bytes` reports, its root change first when it has one.
 */
function readAll(bytes: Uint8Array): HistoryChange[] {
  const reader = BoardHistoryReader.open(bytes);
  const changes: HistoryChange[] = [];
  const root = reader.rootChange();
  if (root !== null) changes.push(root);
  while (!reader.done) changes.push(...reader.read(3));
  reader.free();
  return changes;
}

/**
 * What each change reports of the board's tags and layers, as plain entries.
 */
function entries(changes: readonly HistoryChange[]) {
  return changes.map((change) => ({
    tags: change.tags === undefined ? null : Object.fromEntries(change.tags),
    layers: change.layers === undefined ? null : Object.fromEntries(change.layers),
  }));
}

Deno.test("history names: a change reports the tags and layers it made, changed and removed", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit("block");
  board.setTag(RISK);
  board.setLayer(NOTES);
  board.commit("made");
  board.setTag({ ...RISK, name: "Danger" });
  board.setLayer({ ...NOTES, locked: true });
  board.commit("changed");
  board.setBlockTag("a", "t1", true);
  board.commit("tagged");
  board.removeTag("t1");
  board.removeLayer("l1");
  board.commit("removed");
  const read = entries(readAll(board.document.exportSnapshot()));
  // The board's creation, then the block: neither touches a tag or a layer.
  assertEquals(read.slice(0, 2).map((change) => [change.tags, change.layers]), [
    [null, null],
    [null, null],
  ]);
  assertEquals(read.slice(2), [
    { tags: { t1: RISK }, layers: { l1: NOTES } },
    { tags: { t1: { ...RISK, name: "Danger" } }, layers: { l1: { ...NOTES, locked: true } } },
    { tags: null, layers: null },
    { tags: { t1: null }, layers: { l1: null } },
  ]);
});

Deno.test("history names: a thinned board's root change reports every tag and layer at its cut", () => {
  const board = Board.create();
  board.setTag(RISK);
  board.setTag({ id: "t2", name: "Idea", color: "green" });
  board.setLayer(NOTES);
  board.commit("lists");
  const cut: Record<string, number> = {};
  for (const change of readAll(board.document.exportSnapshot())) {
    cut[change.peer] = Math.max(cut[change.peer] ?? 0, change.counter + change.length);
  }
  board.setTag({ ...RISK, color: "blue" });
  board.commit("after the cut");
  const whole = CrdtDocument.create();
  whole.import(board.document.exportSnapshot());
  const changes = readAll(whole.exportThinnedSnapshot(cut));
  const root = entries(changes)[0];
  assertEquals(root?.tags, { t1: RISK, t2: { id: "t2", name: "Idea", color: "green" } });
  assertEquals(root?.layers, { l1: NOTES });
  assertEquals(entries(changes).at(-1)?.tags, { t1: { ...RISK, color: "blue" } });
});

Deno.test("entriesOf: each id as its reader reads it, null for none or one that does not read", () => {
  const document = new LoroDoc();
  assertEquals(entriesOf(document, "tags", new Set(), readTag), new Map());
  // A document with no such map answers null for each id, and asking makes no root map.
  assertEquals(entriesOf(document, "tags", new Set(["t1"]), readTag), new Map([["t1", null]]));
  assertEquals(Object.keys(document.getShallowValue()), []);
  const tags = document.getMap("tags");
  tags.set("t1", { name: "Risk", color: "red" });
  tags.set("bad", { name: "", color: "red" });
  tags.set("text", "not a tag");
  const read = entriesOf(document, "tags", new Set(["t1", "bad", "text", "gone"]), readTag);
  assertEquals(
    read,
    new Map<string, Tag | null>([["t1", RISK], ["bad", null], ["text", null], ["gone", null]]),
  );
  const layers = document.getMap("layers");
  layers.set("l1", { name: "Notes", z: "V1", hidden: false, locked: false });
  layers.set("l2", { name: "x".repeat(10_000), z: "V2", hidden: false, locked: false });
  assertEquals(
    entriesOf(document, "layers", new Set(["l1", "l2"]), readLayer),
    new Map<string, Layer | null>([["l1", NOTES], ["l2", null]]),
  );
});

Deno.test("entriesOf: ids named like inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    const document = new LoroDoc();
    const tags = document.getMap("tags");
    const words = new Set(PROTOTYPE_WORDS);
    for (const word of words) tags.set(word, { name: `Tag ${word}`, color: "red" });
    const read = entriesOf(document, "tags", words, readTag);
    for (const word of words) {
      const expected = /^[A-Za-z0-9_-]{1,64}$/.test(word)
        ? { id: word, name: `Tag ${word}`, color: "red" }
        : null;
      assertEquals(read.get(word), expected, word);
    }
  });
});

Deno.test("history names: tag and layer ids named like inherited properties reach the change as data", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
    for (const word of words) {
      board.setTag({ id: word, name: `Tag ${word}`, color: "red" });
      board.setLayer({ id: word, name: `Layer ${word}`, z: "V1", hidden: false, locked: false });
    }
    board.commit("made");
    const last = readAll(board.document.exportSnapshot()).at(-1);
    assertEquals([...(last?.tags?.keys() ?? [])].sort(), [...words].sort());
    assertEquals([...(last?.layers?.keys() ?? [])].sort(), [...words].sort());
  });
});
