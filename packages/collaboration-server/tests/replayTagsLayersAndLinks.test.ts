/**
 * A replay draws a block's tags, its layer and a board link's target as the board did (#833,
 * ADR-0175): at the end of the history, at every point of a history full of tag, layer and link
 * edits, in a patch as in a whole frame, after a tag the block carries is removed from the board
 * or brought back, through a thinned board's archive, and through the history worker. Compare
 * names a block whose tags, layer or target changed.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, CrdtDocument, seededRandom } from "@notorious/model";
import { parseReplayReply, type ReplayArchive } from "@notorious/protocol";
import { ARCHIVE_FORMAT, buildArchivePiece, encodeArchivePiece } from "@notorious/vault";
import { ReplayHost, ReplayIndex, ReplaySession } from "../module.ts";
import { changesBeforeStart } from "../src/replayStart.ts";
import { type BoardState, viewOf } from "./replayFixture.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const TARGET = "01JB8Q00000000000000000TGT";
const TARGETS = [TARGET, "01JB8Q00000000000000000NEW"];

/**
 * A replay session over a board's history, with a thinned board's archive when given.
 */
async function sessionOf(bytes: Uint8Array, archive: ReplayArchive = []): Promise<ReplaySession> {
  const reader = BoardHistoryReader.open(bytes);
  const index = new ReplayIndex();
  for (const change of await changesBeforeStart(reader, archive)) index.add(change);
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return new ReplaySession(BOARD, index);
}

/**
 * The board a whole frame at `index` draws, sorted by id.
 */
function drawn(session: ReplaySession, index: number) {
  const frame = session.seek({ index }, true);
  const byId = (left: { id: string }, right: { id: string }) => left.id < right.id ? -1 : 1;
  return { blocks: [...frame.blocks].sort(byId), connectors: [...frame.connectors].sort(byId) };
}

/**
 * Makes one random edit among tags, layers and board links: a tag made, renamed, removed or put
 * on or taken off a sticky, a layer made or removed or a block moved onto one, a card pointed at
 * another board, or a block added or removed.
 */
function randomEdit(board: Board, random: () => number, next: () => number): void {
  const pick = <Item>(items: readonly Item[]): Item | undefined =>
    items[Math.floor(random() * items.length)];
  const stickies = [...board.blocks().values()].filter((block) => block.kind === "sticky");
  const sticky = pick(stickies)?.id;
  const tag = pick(board.tags())?.id;
  const layer = pick(board.layers().filter((one) => one.id !== "default"))?.id;
  const roll = random();
  // Each share of the roll picks one kind of edit; one that has nothing to work on adds a sticky.
  if (roll < 0.12 || sticky === undefined) {
    board.addBlock({ id: `s${next()}`, kind: "sticky", x: next(), y: 0, w: 100, h: 100 });
  } else if (roll < 0.2) board.setTag({ id: `t${next()}`, name: `Tag ${next()}`, color: "red" });
  else if (roll < 0.3 && tag !== undefined) {
    board.setTag({ id: tag, name: `N${next()}`, color: "blue" });
  } else if (roll < 0.38 && tag !== undefined) board.removeTag(tag);
  else if (roll < 0.58 && tag !== undefined) board.setBlockTag(sticky, tag, random() < 0.7);
  else if (roll < 0.64) {
    board.setLayer({
      id: `l${next()}`,
      name: `Layer ${next()}`,
      z: `V${next()}`,
      hidden: false,
      locked: false,
    });
  } else if (roll < 0.68 && layer !== undefined) board.removeLayer(layer);
  else if (roll < 0.78) board.setBlockLayer(sticky, layer ?? null);
  else if (roll < 0.86) {
    board.addBlock({
      id: `k${next()}`,
      kind: "boardLink",
      x: 0,
      y: 500,
      w: 320,
      h: 220,
      target: present(pick(TARGETS)),
    });
  } else if (roll < 0.92) {
    const link = pick([...board.blocks().values()].filter((block) => block.kind === "boardLink"));
    if (link !== undefined) board.setTarget(link.id, present(pick(TARGETS)));
  } else board.removeBlock(sticky);
}

/**
 * A history of `changes` random tag, layer and link edits, and the board after each change.
 */
function taggedHistory(changes: number, seed: number) {
  const random = seededRandom(seed);
  const board = Board.create();
  // The board's creation is the history's first change.
  const states: BoardState[] = [{ blocks: board.blocks(), connectors: board.connectors() }];
  let counter = 0;
  const next = () => counter++;
  for (let step = 0; step < changes; step++) {
    const before = board.document.changeCount();
    try {
      randomEdit(board, random, next);
    } catch {
      // An edit the board refuses (a ninth tag on a sticky) becomes an added sticky.
      board.addBlock({ id: `r${next()}`, kind: "sticky", x: 0, y: 900, w: 100, h: 100 });
    }
    board.commit(`step ${step}`);
    if (board.document.changeCount() > before) {
      states.push({ blocks: board.blocks(), connectors: board.connectors() });
    }
  }
  return { board, states, bytes: board.document.exportSnapshot() };
}

Deno.test("replay tags: the last frame draws a sticky's tags and layer and a link's target", async () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit();
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  board.setBlockTag("a", "t1", true);
  board.setBlockLayer("a", "notes");
  board.addBlock({ id: "l", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: TARGET });
  board.commit();
  const session = await sessionOf(board.document.exportSnapshot());
  const frame = session.seek({ index: session.index.length - 1 });
  const byId = new Map(frame.blocks.map((block) => [block.id, block]));
  assertEquals(byId.get("a"), board.block("a"));
  assertEquals(byId.get("l"), board.block("l"));
  assertEquals([byId.get("a")?.tags, byId.get("a")?.layer], [["t1"], "notes"]);
  assertEquals(byId.get("l")?.target, TARGET);
});

Deno.test("replay tags: every point of a history of tag, layer and link edits draws the board", async () => {
  for (const seed of [1, 2, 3]) {
    const { states, bytes } = taggedHistory(160, seed);
    const session = await sessionOf(bytes);
    assertEquals(session.index.length, states.length, `seed ${seed}`);
    for (let index = 0; index < states.length; index++) {
      assertEquals(
        drawn(session, index),
        viewOf(present(states[index])),
        `seed ${seed} point ${index}`,
      );
    }
  }
});

Deno.test("replay tags: patches in any order draw what whole frames draw", async () => {
  const { bytes, states } = taggedHistory(150, 4);
  const session = await sessionOf(bytes);
  const wholeFrames = await sessionOf(bytes);
  const random = seededRandom(9);
  const shown = new Map<string, unknown>();
  for (let hop = 0; hop < 200; hop++) {
    const point = Math.floor(random() * states.length);
    const patch = session.seek({ index: point });
    if (patch.full) shown.clear();
    for (const id of patch.removed) shown.delete(id);
    for (const block of patch.blocks) shown.set(block.id, block);
    const whole = drawn(wholeFrames, point).blocks;
    const sorted = [...shown].sort((left, right) => left[0] < right[0] ? -1 : 1);
    assertEquals(sorted, whole.map((block) => [block.id, block]), `hop ${hop} at ${point}`);
  }
});

Deno.test("replay tags: compare names a block whose tags, layer or target changed", async () => {
  const board = Board.create();
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "l", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: TARGET });
  board.setBlockTag("a", "t1", true);
  board.commit("before");
  // Nothing touches block a itself: the board's tag goes, and its chip with it.
  board.removeTag("t1");
  board.setBlockLayer("b", "notes");
  board.setTarget("l", present(TARGETS[1]));
  board.commit("after");
  const compared = (await sessionOf(board.document.exportSnapshot())).compare(
    { index: 1 },
    { index: 2 },
  );
  assertEquals(compared.changed, ["a", "b", "l"]);
  assertEquals([compared.added, compared.removed, compared.moved], [[], [], []]);
});

Deno.test("replay tags: a thinned board replayed through its archive draws them from the cut on", async () => {
  const { bytes, states } = taggedHistory(120, 5);
  const cut = 70;
  const piece = buildArchivePiece(bytes, cut);
  // Every archive format started again at 1 under vault format 3 (#2108).
  assertEquals(piece.format, ARCHIVE_FORMAT, "a piece holding tags, layers or targets");
  const document = CrdtDocument.create();
  document.import(bytes);
  const state = document.exportThinnedSnapshot(piece.to);
  const archive = [await encodeArchivePiece(piece)];
  for (const files of [archive, []]) {
    const session = await sessionOf(state, files);
    const offset = files.length === 0 ? cut - 1 : 0;
    for (let index = cut - 1; index < states.length; index++) {
      assertEquals(
        drawn(session, index - offset),
        viewOf(present(states[index])),
        `${files.length} pieces, point ${index}`,
      );
    }
  }
  // The history worker opens it the same way, and every frame reads back through its schema.
  const replies: unknown[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state, archive }, 1);
  for (let round = 0; round < 20 && replies.length === 0; round++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  host.receive({ type: "replay.seek", id: 2, session: "r1", at: { index: 1e9 } }, 2);
  const frame = parseReplayReply(replies.at(-1));
  if (!frame.ok || frame.value.type !== "replay.frame") throw new Error(JSON.stringify(replies));
  const byId = (left: { id: string }, right: { id: string }) => left.id < right.id ? -1 : 1;
  assertEquals([...frame.value.blocks].sort(byId), viewOf(present(states.at(-1))).blocks);
});

Deno.test("replay tags: ids named like inherited properties replay as data", async () => {
  await expectPrototypeUntouched(async () => {
    const board = Board.create();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
    for (const word of words) {
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
      board.setTag({ id: word, name: `Tag ${word}`, color: "red" });
      board.setLayer({ id: word, name: `Layer ${word}`, z: "V1", hidden: false, locked: false });
    }
    board.commit();
    for (const word of words) {
      board.setBlockTag(word, word, true);
      board.setBlockLayer(word, word);
    }
    board.commit();
    board.removeTag("__proto__");
    board.removeLayer("constructor");
    board.commit();
    const session = await sessionOf(board.document.exportSnapshot());
    for (let index = 0; index < session.index.length; index++) session.seek({ index });
    const last = drawn(session, session.index.length - 1);
    assertEquals(last, viewOf({ blocks: board.blocks(), connectors: board.connectors() }));
  });
});
