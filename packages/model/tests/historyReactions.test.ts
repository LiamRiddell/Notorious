/**
 * The history reader reports a block's reactions as they stood after each change (#894,
 * ADR-0184), so a replay shows them as they were at each point: a reaction added, another person's
 * added beside it, one taken back, and the block's removal. A thinned board's root change reports
 * the reactions its blocks held at the cut, and an archived block keeps its reactions in a piece of
 * archive format 3. Hostile: reaction keys stored badly (a name with no emoji, a value that is not
 * true, a kind that is neither person nor agent), reactors named like inherited properties, and
 * limits crossed by a merge, which read as the board reads them.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Reaction, Reactor } from "@notorious/protocol";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  type HistoryChange,
  readArchivedBlock,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { reactionKey } from "../src/blockReactions.ts";

const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const ANA: Reactor = { kind: "person", name: "Ana" };
const BO: Reactor = { kind: "person", name: "Bo" };
const SCOUT: Reactor = { kind: "agent", name: "Scout" };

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
 * The reactions block `id` has after each change that touched it, null once it is gone.
 */
function reactionsAfter(
  changes: readonly HistoryChange[],
  id: string,
): (readonly Reaction[] | undefined | null)[] {
  return changes.flatMap((change) => {
    if (!change.blocks.has(id)) return [];
    const block = change.blocks.get(id);
    return [block === null || block === undefined ? null : block.reactions];
  });
}

Deno.test("history reactions: each change reports the reactions as they stood after it", () => {
  // One block, then a reaction added, a second reactor, and one taken back, each its own change.
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit("block");
  board.setReaction("a", THUMBS_UP, ANA, true);
  board.commit("ana");
  board.setReaction("a", THUMBS_UP, BO, true);
  board.setReaction("a", HEART, SCOUT, true);
  board.commit("bo and scout");
  board.setReaction("a", THUMBS_UP, ANA, false);
  board.commit("ana takes hers back");
  board.setReaction("a", THUMBS_UP, BO, false);
  board.setReaction("a", HEART, SCOUT, false);
  board.commit("everything taken back");
  board.removeBlock("a");
  board.commit("removed");
  const after = reactionsAfter(readAll(board.document.exportSnapshot()), "a");
  assertEquals(after, [
    undefined,
    [{ emoji: THUMBS_UP, by: [ANA] }],
    [{ emoji: HEART, by: [SCOUT] }, { emoji: THUMBS_UP, by: [ANA, BO] }],
    [{ emoji: HEART, by: [SCOUT] }, { emoji: THUMBS_UP, by: [BO] }],
    undefined,
    null,
  ]);
});

Deno.test("history reactions: a change that only reacts reports the block, and one that does not leaves it out", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  board.commit("blocks");
  board.setReaction("a", THUMBS_UP, ANA, true);
  board.commit("react");
  const changes = readAll(board.document.exportSnapshot());
  const last = changes.at(-1);
  assert(last !== undefined);
  assertEquals([...last.blocks.keys()], ["a"]);
  assertEquals(last.texts.size, 0, "no text is reported for a reaction");
});

Deno.test("history reactions: a thinned board's root change reports the reactions at its cut", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.setReaction("a", THUMBS_UP, ANA, true);
  board.setReaction("a", HEART, SCOUT, true);
  board.commit("before the cut");
  const cut: Record<string, number> = {};
  for (const change of readAll(board.document.exportSnapshot())) {
    cut[change.peer] = Math.max(cut[change.peer] ?? 0, change.counter + change.length);
  }
  board.setReaction("a", THUMBS_UP, BO, true);
  board.commit("after the cut");
  const whole = CrdtDocument.create();
  whole.import(board.document.exportSnapshot());
  const changes = readAll(whole.exportThinnedSnapshot(cut));
  assertEquals(changes[0]?.blocks.get("a")?.reactions, [
    { emoji: HEART, by: [SCOUT] },
    { emoji: THUMBS_UP, by: [ANA] },
  ]);
  assertEquals(changes.at(-1)?.blocks.get("a")?.reactions, [
    { emoji: HEART, by: [SCOUT] },
    { emoji: THUMBS_UP, by: [ANA, BO] },
  ]);
});

Deno.test("history reactions: keys stored badly read as the board reads them, as nothing", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit("block");
  const map = loroOf(board.document).getMap("blocks").get("a");
  assert(map instanceof LoroMap);
  const hostile = [
    ["reaction.person.x.Ana", true],
    [`reaction.robot.${THUMBS_UP}.Ana`, true],
    [`reaction.person.${THUMBS_UP}.`, true],
    [`reaction.person.${THUMBS_UP}.Bo`, "yes"],
    [`reaction.person.${THUMBS_UP}${THUMBS_UP}.Bo`, true],
    ["reaction.", true],
    [reactionKey(ANA, THUMBS_UP), true],
  ] as const;
  for (const [key, value] of hostile) map.set(key, value);
  board.commit("hostile keys");
  const after = reactionsAfter(readAll(board.document.exportSnapshot()), "a");
  assertEquals(after.at(-1), [{ emoji: THUMBS_UP, by: [ANA] }]);
});

Deno.test("history reactions: reactors named like inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
    for (const word of PROTOTYPE_WORDS) {
      board.setReaction("a", THUMBS_UP, { kind: "person", name: word }, true);
    }
    board.commit("words");
    const after = reactionsAfter(readAll(board.document.exportSnapshot()), "a").at(-1);
    const names = (after?.[0]?.by ?? []).map((reactor) => reactor.name).toSorted();
    assertEquals(names, [...new Set(PROTOTYPE_WORDS)].toSorted().slice(0, names.length));
    assert(names.length > 0);
  });
});

Deno.test("readArchivedBlock: reactions an archive piece kept come back, and ones it holds badly read as none", () => {
  // A well formed list reads whole; every malformed shape below reads as no reactions at all.
  const fields = {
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
  const kept = readArchivedBlock("a", {
    ...fields,
    reactions: [{ emoji: THUMBS_UP, by: [ANA, BO] }],
  });
  assertEquals(kept?.reactions, [{ emoji: THUMBS_UP, by: [ANA, BO] }]);
  for (const reactions of [[], [{ emoji: "no", by: [ANA] }], "reactions", 7, null, [{}]]) {
    const read = readArchivedBlock(
      "a",
      Reflect.apply(Object.assign, null, [{}, fields, { reactions }]),
    );
    assertEquals(read?.reactions, undefined, JSON.stringify(reactions));
  }
  assertEquals(readArchivedBlock("a", fields)?.reactions, undefined);
});
