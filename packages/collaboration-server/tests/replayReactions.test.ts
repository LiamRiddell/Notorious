/**
 * A replay shows a block's reactions as they were at each point (#894, ADR-0184): a frame carries
 * them, the next frame's patch changes only the block that reacted, a jump back shows the earlier
 * ones, a comparison of two points calls a block that only gained or lost a reaction changed (and
 * not moved), and the host's frame reads back through the protocol's schema. A reaction taken
 * back and a block removed show none. Hostile: a reactor named like an inherited property and
 * a board of 1,000 reacted blocks, which one frame carries within the frame limit.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader } from "@notorious/model";
import { parseReplayReply, type Reactor } from "@notorious/protocol";
import { ReplayHost, ReplayIndex, ReplaySession } from "../module.ts";

const BOARD = "01JB8Q00000000000000000RPX";
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const ANA: Reactor = { kind: "person", name: "Ana" };
const BO: Reactor = { kind: "person", name: "Bo" };

/**
 * A board with sticky `a` and `b`, and the changes that follow: 0 adds both, 1 Ana reacts to `a`,
 * 2 Bo reacts to `a` and Ana to `b`, 3 Ana takes her reaction to `a` back, 4 `a` is removed.
 */
function history(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  board.commit("blocks");
  board.setReaction("a", THUMBS_UP, ANA, true);
  board.commit("ana");
  board.setReaction("a", THUMBS_UP, BO, true);
  board.setReaction("b", HEART, ANA, true);
  board.commit("bo and ana");
  board.setReaction("a", THUMBS_UP, ANA, false);
  board.commit("ana takes hers back");
  board.removeBlock("a");
  board.commit("removed");
  return board;
}

/**
 * A replay index over a board's whole history.
 */
function indexOf(board: Board): ReplayIndex {
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return index;
}

/**
 * The reactions block `id` shows in the frame at `point`, as `emoji:name,name`, when shown.
 */
function shown(session: ReplaySession, point: number, id: string): string[] | null {
  const frame = session.seek({ index: point }, true);
  const block = frame.blocks.find((one) => one.id === id);
  if (block === undefined) return null;
  return (block.reactions ?? []).map((one) =>
    `${one.emoji}:${one.by.map((who) => who.name).join(",")}`
  );
}

Deno.test("replay reactions: each point shows the reactions as they were then", () => {
  const session = new ReplaySession(BOARD, indexOf(history()));
  // Change 0 is the board's creation, so the points run one further than the list above.
  assertEquals(shown(session, 1, "a"), []);
  assertEquals(shown(session, 2, "a"), [`${THUMBS_UP}:Ana`]);
  assertEquals(shown(session, 3, "a"), [`${THUMBS_UP}:Ana,Bo`]);
  assertEquals(shown(session, 3, "b"), [`${HEART}:Ana`]);
  assertEquals(shown(session, 4, "a"), [`${THUMBS_UP}:Bo`]);
  assertEquals(shown(session, 5, "a"), null, "removed");
  // Going back shows the earlier ones again, and the live board's are never involved.
  assertEquals(shown(session, 2, "a"), [`${THUMBS_UP}:Ana`]);
});

Deno.test("replay reactions: a patch frame carries only the block that reacted", () => {
  const session = new ReplaySession(BOARD, indexOf(history()));
  session.seek({ index: 2 }, true);
  const next = session.seek({ index: 3 });
  assertEquals(next.full, false);
  assertEquals(next.blocks.map((block) => block.id).sort(), ["a", "b"]);
  const sticky = next.blocks.find((block) => block.id === "a");
  assertEquals(sticky?.reactions, [{ emoji: THUMBS_UP, by: [ANA, BO] }]);
});

Deno.test("replay reactions: a comparison calls a block that only gained a reaction changed, not moved", () => {
  const session = new ReplaySession(BOARD, indexOf(history()));
  const compared = session.compare({ index: 1 }, { index: 2 });
  assertEquals(compared.changed, ["a"]);
  assertEquals(compared.moved, []);
  assertEquals(compared.added, []);
  const same = session.compare({ index: 1 }, { index: 1 });
  assertEquals(same.changed, []);
  const taken = session.compare({ index: 3 }, { index: 4 });
  assertEquals(taken.changed, ["a"], "a reaction taken back is a change too");
});

Deno.test("replay reactions: the host's frame reads back through the protocol's schema", async () => {
  const state = history().document.exportSnapshot();
  const replies: unknown[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
  for (let round = 0; round < 50 && replies.length === 0; round++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  host.receive({ type: "replay.seek", id: 2, session: "r1", at: { index: 3 } }, 2);
  const frame = parseReplayReply(replies.at(-1));
  assert(frame.ok && frame.value.type === "replay.frame", JSON.stringify(replies.at(-1)));
  const sticky = frame.value.blocks.find((block) => block.id === "a");
  assertEquals(sticky?.reactions, [{ emoji: THUMBS_UP, by: [ANA, BO] }]);
});

Deno.test("replay reactions: a thousand reacted blocks fit one frame", () => {
  const board = Board.create();
  for (let at = 0; at < 1_000; at++) {
    board.addBlock({ id: `b${at}`, kind: "sticky", x: at, y: 0, w: 100, h: 100 });
    board.setReaction(`b${at}`, THUMBS_UP, ANA, true);
  }
  board.commit("many");
  const index = indexOf(board);
  const session = new ReplaySession(BOARD, index);
  const frame = session.seek({ index: index.length - 1 }, true);
  assertEquals(frame.blocks.length, 1_000);
  assert(frame.blocks.every((block) => block.reactions?.length === 1));
});

Deno.test("replay reactions: reactors named like inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
    board.commit("block");
    for (const word of PROTOTYPE_WORDS) {
      board.setReaction("a", THUMBS_UP, { kind: "agent", name: word }, true);
    }
    board.commit("words");
    const session = new ReplaySession(BOARD, indexOf(board));
    const frame = session.seek({ index: 2 }, true);
    const names = frame.blocks[0]?.reactions?.[0]?.by.map((who) => who.name) ?? [];
    assert(names.length > 0);
    assert(names.every((name) => PROTOTYPE_WORDS.includes(name)));
  });
});
