/**
 * @module
 * The search host saves one board's entries a turn (#1532): a save of many boards lets the
 * worker's queue run between boards, so a query waits for one board's encoding at most, never for
 * every board's. A board forgotten while the save goes on is not written back, and one read again
 * is saved as it now is. Hostile: a store whose writes fail, prototype names as board ids.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { type ErrorReply, type SearchReply } from "@notorious/protocol";
import { decodeSegment, MemorySegmentStore, SearchHost, type SegmentStore } from "../module.ts";

const VAULT = "01JB8Q00000000000000000VAT";

/**
 * A board id from a number.
 */
function boardId(at: number): string {
  return `01JB8Q00000000000000000${at.toString().padStart(3, "0")}`;
}

/**
 * A board of stickies holding `texts`.
 */
function boardOf(texts: readonly string[]): Board {
  const board = Board.create();
  texts.forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  board.commit("texts");
  return board;
}

/**
 * A host over `store` holding `count` boards read, with its replies.
 */
async function hostOf(store: SegmentStore, count: number) {
  const replies: (SearchReply | ErrorReply)[] = [];
  const host = new SearchHost((reply) => replies.push(reply), {
    openStore: () => store,
    savePauseMs: 60_000,
  });
  host.receive({ type: "search.start", id: 1, folder: "/app data/search" }, 1);
  for (let at = 0; at < count; at++) {
    const state = boardOf([`budget ${at}`, "hiring plan"]).document.exportSnapshot();
    host.receive(
      { type: "search.board", id: 10 + at, board: boardId(at), vault: VAULT, state, only: null },
      10 + at,
    );
  }
  await host.settled();
  return { host, replies };
}

/**
 * How many turns of the timer queue run until `done` resolves.
 */
async function turnsUntil(done: Promise<void>): Promise<number> {
  let turns = 0;
  let finished = false;
  const tick = () => {
    if (finished) return;
    turns += 1;
    setTimeout(tick, 0);
  };
  setTimeout(tick, 0);
  await done;
  finished = true;
  return turns;
}

Deno.test("save turns: the queue runs between boards while many are saved", async () => {
  const store = new MemorySegmentStore();
  const { host, replies } = await hostOf(store, 20);
  host.receive({ type: "search.save", id: 500 }, 500);
  const turns = await turnsUntil(host.settled());
  // One board in one turn gave none; one a turn gives about one turn a board.
  assert(turns >= 10, `the save gave the queue ${turns} turns for 20 boards`);
  assertEquals(store.size, 20);
  const saved = replies.find((reply) => reply.id === 500);
  assertEquals(saved?.type === "search.saved" ? saved.boards : null, 20);
});

Deno.test("save turns: a board forgotten while the save goes on is not written back", async () => {
  const store = new MemorySegmentStore();
  const { host } = await hostOf(store, 5);
  host.receive({ type: "search.save", id: 500 }, 500);
  // The first board is taken at once; the last is forgotten before its turn comes.
  host.receive({ type: "search.forget", id: 501, board: boardId(4), discard: true }, 501);
  await host.settled();
  assertEquals(await store.read(VAULT, boardId(4)), null);
  assert((await store.read(VAULT, boardId(3))) !== null);
});

Deno.test("save turns: a board read again while the save goes on is saved as it now is", async () => {
  const store = new MemorySegmentStore();
  const { host } = await hostOf(store, 4);
  host.receive({ type: "search.save", id: 500 }, 500);
  const state = boardOf(["quarterly forecast"]).document.exportSnapshot();
  host.receive(
    { type: "search.board", id: 502, board: boardId(3), vault: VAULT, state, only: null },
    502,
  );
  await host.settled();
  host.receive({ type: "search.save", id: 503 }, 503);
  await host.settled();
  const bytes = await store.read(VAULT, boardId(3));
  assert(bytes !== null);
  const segment = decodeSegment(bytes, boardId(3));
  assert(segment?.blocks.some((block) => block.words.includes("quarterly")) === true);
});

Deno.test("save turns: a store whose writes fail saves nothing and answers none written", async () => {
  const memory = new MemorySegmentStore();
  const failing: SegmentStore = {
    read: (vault, board) => memory.read(vault, board),
    write: () => Promise.reject(new Deno.errors.PermissionDenied("the disk is full")),
    remove: (vault, board) => memory.remove(vault, board),
    list: (vault) => memory.list(vault),
    head: (vault, board, length) => memory.head(vault, board, length),
  };
  const { host, replies } = await hostOf(failing, 3);
  host.receive({ type: "search.save", id: 500 }, 500);
  await host.settled();
  const saved = replies.find((reply) => reply.id === 500);
  assertEquals(saved?.type === "search.saved" ? saved.boards : null, 0);
});

Deno.test("save turns: prototype names as words are entries like any other", async () => {
  const store = new MemorySegmentStore();
  const replies: (SearchReply | ErrorReply)[] = [];
  const host = new SearchHost((reply) => replies.push(reply), { openStore: () => store });
  host.receive({ type: "search.start", id: 1, folder: "/app data/search" }, 1);
  const state = boardOf(PROTOTYPE_WORDS).document.exportSnapshot();
  host.receive(
    { type: "search.board", id: 2, board: boardId(0), vault: VAULT, state, only: null },
    2,
  );
  await host.settled();
  host.receive({ type: "search.save", id: 3 }, 3);
  await host.settled();
  assertEquals(store.size, 1);
  host.close();
});
