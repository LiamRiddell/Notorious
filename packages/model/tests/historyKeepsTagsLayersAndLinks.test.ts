/**
 * The history reader reads every field the board reads (#833, ADR-0175): a board link's target,
 * a block's layer, and the tags it carries, read against the board's tags at that change. A
 * change to the board's tags reports every block whose tags read differently because of it, on a
 * board that keeps its whole history and on a thinned one. The archive reads the same fields
 * back. A drawing's definition is the drawings plugin's (ADR-0390), so a stand-in joins here.
 */
import "#sticky-kind";
import "./strokeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { LoroDoc, LoroMap } from "loro-crdt";
import { MAX_BLOCK_TAGS, MAX_STROKE_POINTS, type Tag } from "@notorious/protocol";
import {
  type ArchivedBlockFields,
  Board,
  BoardHistoryReader,
  type HistoryBlock,
  type HistoryChange,
  readArchivedBlock,
} from "../module.ts";
import { carriersOf } from "../src/boardHistory.ts";
import { documentTags, withCarriedTags } from "../src/boardTags.ts";
import { loroOf } from "../src/crdt.ts";

const TARGET = "01JB8Q00000000000000000TGT";
const RISK: Tag = { id: "risk", name: "Risk", color: "red" };
const IDEA: Tag = { id: "idea", name: "Idea", color: "green" };

/**
 * Every change a reader over `bytes` reports, its root change first when it has one.
 */
function readAll(bytes: Uint8Array, withRoot = true): HistoryChange[] {
  const reader = BoardHistoryReader.open(bytes);
  const changes: HistoryChange[] = [];
  const root = withRoot ? reader.rootChange() : null;
  if (root !== null) changes.push(root);
  while (!reader.done) changes.push(...reader.read(7));
  reader.free();
  return changes;
}

/**
 * Each block as the last change that touched it left it.
 */
function lastBlocks(changes: readonly HistoryChange[]): Map<string, HistoryBlock | null> {
  const blocks = new Map<string, HistoryBlock | null>();
  for (const change of changes) for (const [id, block] of change.blocks) blocks.set(id, block);
  return blocks;
}

/**
 * The board's block as the history should read it: every field but its text.
 */
function live(board: Board, id: string): HistoryBlock {
  const { text: _text, ...fields } = present(board.block(id), id);
  return fields;
}

/**
 * The version after a run of changes.
 */
function versionAfter(changes: readonly HistoryChange[]): Record<string, number> {
  const version: Record<string, number> = {};
  for (const change of changes) {
    const end = change.counter + change.length;
    if (end > (version[change.peer] ?? 0)) version[change.peer] = end;
  }
  return version;
}

/**
 * A board with a tagged sticky on a layer and a board link card, each step its own change.
 */
function taggedBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit("add a");
  board.setTag(RISK);
  board.setTag(IDEA);
  board.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  board.commit("tags and layer");
  board.setBlockTag("a", "risk", true);
  board.setBlockTag("a", "idea", true);
  board.setBlockLayer("a", "notes");
  board.commit("tag a");
  board.addBlock({ id: "l", kind: "boardLink", x: 400, y: 0, w: 320, h: 220, target: TARGET });
  board.commit("add link");
  return board;
}

Deno.test("history fields: a sticky's tags and layer and a link's target read as the board reads them", () => {
  const board = taggedBoard();
  const blocks = lastBlocks(readAll(board.document.exportSnapshot()));
  assertEquals(blocks.get("a"), live(board, "a"));
  assertEquals(blocks.get("a")?.tags, ["idea", "risk"], "in the board's name order");
  assertEquals(blocks.get("a")?.layer, "notes");
  assertEquals(blocks.get("l"), live(board, "l"));
  assertEquals(blocks.get("l")?.target, TARGET);
});

Deno.test("history fields: removing, renaming and restoring a tag reports the blocks carrying it", () => {
  const board = taggedBoard();
  board.addBlock({ id: "b", kind: "sticky", x: 0, y: 300, w: 200, h: 200 });
  board.setBlockTag("b", "risk", true);
  board.commit("tag b");
  const before = readAll(board.document.exportSnapshot()).length;
  board.removeTag("risk");
  board.commit("remove risk");
  // A rename puts "Risk" before "Idea" once the tag is back.
  board.setTag({ ...RISK, name: "Alarm" });
  board.commit("risk back as Alarm");
  board.setTag({ ...IDEA, color: "blue" });
  board.commit("recolor idea");
  const changes = readAll(board.document.exportSnapshot()).slice(before);
  const [removed, restored, recolored] = changes;
  assertEquals([...present(removed, "removal").blocks.keys()].sort(), ["a", "b"]);
  assertEquals(removed?.blocks.get("a")?.tags, ["idea"]);
  assertEquals(removed?.blocks.get("b")?.tags, undefined, "a block left with none has no field");
  assertEquals(restored?.blocks.get("a")?.tags, ["risk", "idea"]);
  assertEquals(restored?.blocks.get("b")?.tags, ["risk"]);
  // A recolor reads the carrier again, and it reads the same.
  assertEquals(recolored?.blocks.get("a"), live(board, "a"));
  assertEquals(lastBlocks(changes).get("b"), live(board, "b"));
});

Deno.test("history fields: a tag made and put on a block in one change reads at once", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.setTag(RISK);
  board.setBlockTag("a", "risk", true);
  board.commit();
  assertEquals(lastBlocks(readAll(board.document.exportSnapshot())).get("a")?.tags, ["risk"]);
});

Deno.test("history fields: a block removed while it carried a tag is not reported again", () => {
  const board = taggedBoard();
  board.removeBlock("a");
  board.commit("remove a");
  board.removeTag("risk");
  board.commit("remove risk");
  const changes = readAll(board.document.exportSnapshot());
  assertEquals([...present(changes.at(-1), "last").blocks.keys()], []);
});

Deno.test("history fields: a thinned board reads the tags at its cut and the carriers after it", () => {
  const board = taggedBoard();
  const whole = readAll(board.document.exportSnapshot());
  board.removeTag("risk");
  board.commit("remove risk");
  board.setLayer({ id: "late", name: "Late", z: "V2", hidden: false, locked: false });
  board.setBlockLayer("a", "late");
  board.setTarget("l", "01JB8Q00000000000000000NEW");
  board.commit("late edits");
  const bytes = board.document.exportThinnedSnapshot(versionAfter(whole));
  const [root, ...after] = readAll(bytes);
  assertEquals(root?.blocks.get("a")?.tags, ["idea", "risk"], "the tags at the cut");
  assertEquals(root?.blocks.get("l")?.target, TARGET);
  // Read without the root change, the carriers of a tag are found on the board itself.
  for (const changes of [after, readAll(bytes, false)]) {
    const blocks = lastBlocks(changes);
    assertEquals(blocks.get("a"), live(board, "a"));
    assertEquals(blocks.get("l"), live(board, "l"));
  }
});

Deno.test("history fields: a stroke with the most points allowed reads them all", () => {
  const board = Board.create();
  const points = Array.from({ length: MAX_STROKE_POINTS }, (_, i) => [i % 400, i % 300, 0.5])
    .flat();
  board.addBlock({ id: "s", kind: "stroke", x: 0, y: 0, w: 400, h: 300, points });
  board.commit();
  const block = lastBlocks(readAll(board.document.exportSnapshot())).get("s");
  assertEquals(block?.points?.length, MAX_STROKE_POINTS * 3);
  assertEquals(block, live(board, "s"));
});

Deno.test("history fields: tag and layer ids named like inherited properties stay data", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
    words.forEach((word, i) => board.setTag({ id: word, name: `Tag ${i}`, color: "red" }));
    for (const word of words.slice(0, MAX_BLOCK_TAGS)) board.setBlockTag("a", word, true);
    board.setLayer({ id: "__proto__", name: "Odd", z: "V1", hidden: false, locked: false });
    board.setBlockLayer("a", "__proto__");
    board.addBlock({ id: "constructor", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
    board.setBlockTag("constructor", "__proto__", true);
    board.commit();
    board.removeTag("__proto__");
    board.commit();
    const blocks = lastBlocks(readAll(board.document.exportSnapshot()));
    assertEquals(blocks.get("a"), live(board, "a"));
    assertEquals(blocks.get("a")?.layer, "__proto__");
    assertEquals(blocks.get("constructor"), live(board, "constructor"));
    assertEquals(blocks.get("constructor")?.tags, undefined);
  });
});

Deno.test("history fields: a block storing a hundred tag keys reads the board's first eight", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  for (let i = 0; i < 100; i++) {
    board.setTag({ id: `t${String(i).padStart(3, "0")}`, name: `N${i}`, color: "red" });
  }
  board.commit();
  // Two writers tagging at once can store more than a block takes; a hostile one any number.
  const block = present(loroOf(board.document).getMap("blocks").get("a"), "a");
  assert(block instanceof LoroMap);
  for (let i = 0; i < 100; i++) block.set(`tag.t${String(i).padStart(3, "0")}`, true);
  block.set("tag.not an id", true);
  block.set("tag.t000x", "yes");
  board.commit();
  const read = lastBlocks(readAll(board.document.exportSnapshot())).get("a");
  assertEquals(read?.tags?.length, MAX_BLOCK_TAGS);
  assertEquals(read, live(board, "a"));
});

Deno.test("carriersOf: every block storing each tag, read key by key", async () => {
  const document = new LoroDoc();
  const blocks = document.getMap("blocks");
  const first = blocks.setContainer("a", new LoroMap());
  first.set("tag.risk", true);
  first.set("tag.idea", true);
  first.set("tag.off", false);
  first.set("style.fill", "blue");
  const second = blocks.setContainer("__proto__", new LoroMap());
  second.set("tag.risk", true);
  second.set("tag.constructor", true);
  blocks.set("plain", { "tag.risk": true });
  const bad = blocks.setContainer("not an id", new LoroMap());
  bad.set("tag.risk", true);
  await expectPrototypeUntouched(() => {
    const carriers = carriersOf(blocks);
    assertEquals([...carriers.keys()].sort(), ["constructor", "idea", "risk"]);
    assertEquals([...carriers.get("risk") ?? []].sort(), ["__proto__", "a"]);
    assertEquals([...carriers.get("constructor") ?? []], ["__proto__"]);
  });
  assertEquals(carriersOf(new LoroDoc().getMap("blocks")).size, 0);
});

Deno.test("withCarriedTags: the board's tags in its order, eight at most, or no field", () => {
  const block: { readonly id: string; readonly tags?: readonly string[] } = { id: "a" };
  const board = [IDEA, RISK];
  assertEquals(withCarriedTags(block, [], board), block);
  assertEquals(
    withCarriedTags(block, ["gone"], board),
    block,
    "a tag the board lacks reads as none",
  );
  assertEquals(withCarriedTags(block, ["risk", "idea"], board), {
    id: "a",
    tags: ["idea", "risk"],
  });
  const many = Array.from(
    { length: 12 },
    (_, i): Tag => ({ id: `t${i}`, name: `N${i}`, color: "red" }),
  );
  const stored = many.map((tag) => tag.id).reverse();
  assertEquals(withCarriedTags(block, stored, many).tags, many.slice(0, 8).map((tag) => tag.id));
  const odd = PROTOTYPE_WORDS.map((word, i): Tag => ({ id: word, name: `W${i}`, color: "red" }));
  assertEquals(withCarriedTags(block, ["__proto__"], odd).tags, ["__proto__"]);
});

Deno.test("documentTags: none without a tags map, and asking never makes one", () => {
  const document = new LoroDoc();
  assertEquals(documentTags(document), []);
  assertEquals(Object.keys(document.getShallowValue()), [], "the read made no root map");
  const tags = document.getMap("tags");
  tags.set("risk", { name: "Risk", color: "red" });
  tags.set("idea", { name: "Idea", color: "green" });
  tags.set("bad", { name: "", color: "red" });
  tags.set("__proto__", "not a tag");
  assertEquals(documentTags(document), [IDEA, RISK]);
});

/**
 * An archived sticky with no new fields, as a piece of format 1 holds one.
 */
const ARCHIVED: ArchivedBlockFields = {
  kind: "sticky",
  x: 0,
  y: 0,
  w: 200,
  h: 200,
  title: "",
  parent: null,
  collapsed: false,
  style: {},
};

Deno.test("readArchivedBlock: a target, a layer and tags read back as the board reads them", () => {
  const link = { ...ARCHIVED, kind: "boardLink", target: TARGET };
  assertEquals(readArchivedBlock("l", link)?.target, TARGET);
  assertEquals(readArchivedBlock("a", { ...ARCHIVED, layer: "notes" })?.layer, "notes");
  assertEquals(readArchivedBlock("a", { ...ARCHIVED, tags: ["risk", "idea"] })?.tags, [
    "risk",
    "idea",
  ]);
  // A piece of format 1 has none of them, and reads as it always did.
  const older = readArchivedBlock("a", ARCHIVED);
  assertEquals([older?.target, older?.layer, older?.tags], [undefined, undefined, undefined]);
});

Deno.test("readArchivedBlock: a target on a kind that links nowhere, Default and bad tags read as none", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(readArchivedBlock("a", { ...ARCHIVED, target: TARGET })?.target, undefined);
    const badTarget = { ...ARCHIVED, kind: "boardLink", target: "../../etc" };
    assertEquals(readArchivedBlock("l", badTarget)?.target, undefined);
    assertEquals(readArchivedBlock("a", { ...ARCHIVED, layer: "default" })?.layer, undefined);
    assertEquals(readArchivedBlock("a", { ...ARCHIVED, layer: "no spaces" })?.layer, undefined);
    const hostile: unknown[] = [
      [],
      ["risk", "risk"],
      Array.from({ length: MAX_BLOCK_TAGS + 1 }, (_, i) => `t${i}`),
      ["not an id"],
      [1, 2],
      "risk",
      { 0: "risk" },
    ];
    for (const tags of hostile) {
      const fields = Reflect.apply(Object.assign, null, [{}, ARCHIVED, { tags }]);
      assertEquals(readArchivedBlock("a", fields)?.tags, undefined, JSON.stringify(tags));
    }
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word)).slice(0, 8);
    assertEquals(readArchivedBlock("a", { ...ARCHIVED, tags: words })?.tags, words);
    assertEquals(readArchivedBlock("a", { ...ARCHIVED, layer: "__proto__" })?.layer, "__proto__");
  });
});
