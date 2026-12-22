/**
 * @module
 * The search host keeping each board's entries on disk (ADR-0154): saved after a pause or when
 * asked, loaded back into a new host, read again only where the board changed since, refused
 * when stale or damaged, and removed with a board removed. Hostile names never reach a path.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PATH_ESCAPES, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { type ErrorReply, type SearchReply } from "@notorious/protocol";
import {
  decodeSegment,
  encodeSegment,
  MemorySegmentStore,
  SearchHost,
  type SegmentStore,
} from "../module.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * A host saving into `store`, its replies, and a counter of requests.
 */
class Subject {
  readonly replies: (SearchReply | ErrorReply)[] = [];
  readonly host: SearchHost;
  #id = 0;

  constructor(readonly store: SegmentStore, savePauseMs = 60_000) {
    this.host = new SearchHost((reply) => this.replies.push(reply), {
      openStore: () => store,
      savePauseMs,
    });
    this.send({ type: "search.start", folder: "/app data/search" });
  }

  /**
   * Sends a request with the next id and answers the reply it got, once every load and save
   * under way has finished.
   */
  async send(request: Record<string, unknown>): Promise<SearchReply | ErrorReply> {
    const id = ++this.#id;
    const before = this.replies.length;
    this.host.receive({ ...request, id }, id);
    await this.host.settled();
    return present(this.replies.slice(before).find((reply) => reply.id === id), "reply");
  }

  read(board: Board, only: string[] | null = null, id = BOARD) {
    return this.send({
      type: "search.board",
      board: id,
      vault: VAULT,
      state: board.document.exportSnapshot(),
      only,
    });
  }

  async found(query: string): Promise<string[]> {
    const reply = await this.send({
      type: "search.query",
      query,
      limit: 50,
      boards: null,
      kinds: null,
    });
    return reply.type === "search.answer" ? reply.hits.map((hit) => hit.id).sort() : [];
  }
}

/**
 * How many boards a save answered it wrote, or null for another reply.
 */
function savedCount(reply: SearchReply | ErrorReply): number | null {
  return reply.type === "search.saved" ? reply.boards : null;
}

/**
 * A board of one sticky per text, `s0` upwards, and a connector from the first to the second.
 */
function boardOf(texts: readonly string[]): Board {
  const board = Board.create();
  texts.forEach((text, index) => {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 300, y: 0, w: 200, h: 200, text });
  });
  if (texts.length > 1) board.addConnector("c1", "s0", "s1", "leads");
  board.commit("texts");
  return board;
}

Deno.test("search host saving: a board saved and loaded by a new host answers at once", async () => {
  const store = new MemorySegmentStore();
  const first = new Subject(store);
  await first.read(boardOf(["Budget review", "Hiring plan"]));
  assertEquals(await first.send({ type: "search.save" }), {
    type: "search.saved",
    id: 3,
    boards: 1,
  });
  // Nothing changed since: a second save writes nothing.
  assertEquals((await first.send({ type: "search.save" })).type, "search.saved");
  assertEquals(first.replies.at(-1), { type: "search.saved", id: 4, boards: 0 });
  const second = new Subject(store);
  const loaded = await second.send({ type: "search.load", vault: VAULT, boards: [BOARD, OTHER] });
  assertEquals(loaded, { type: "search.loaded", id: 2, boards: [BOARD] });
  assertEquals(await second.found("budg"), ["s0"]);
  assertEquals(await second.found("leads"), ["c1"]);
  assertEquals(await second.found("hiring plan"), ["s1"]);
  assertEquals(second.host.size, first.host.size);
});

Deno.test("search host saving: a loaded board reads only what changed since it was saved", async () => {
  const store = new MemorySegmentStore();
  const board = boardOf(["alpha", "beta", "gamma"]);
  const first = new Subject(store);
  await first.read(board);
  await first.send({ type: "search.save" });
  // The saved s0 is marked with a word the board never had: still found after the board's
  // history is read, it shows s0 was not read again.
  const saved = present(decodeSegment(present(await store.read(VAULT, BOARD)), BOARD));
  const blocks = saved.blocks.map((block) =>
    block.id === "s0" ? { ...block, words: ["marked"], counts: [1] } : block
  );
  await store.write(VAULT, BOARD, encodeSegment({ ...saved, blocks }));
  // Edits made while the app was closed, by whoever: the history names them.
  board.insertText("s1", 0, "orchard ");
  board.removeBlock("s2");
  board.removeConnector("c1");
  board.commit("while closed");
  const second = new Subject(store);
  await second.send({ type: "search.load", vault: VAULT, boards: [BOARD] });
  // Before its history is read, the board answers as it was saved.
  assertEquals(await second.found("gamma"), ["s2"]);
  assertEquals(await second.read(board), {
    type: "search.indexed",
    id: 4,
    board: BOARD,
    blocks: 2,
  });
  assertEquals(await second.found("orchard"), ["s1"]);
  assertEquals(await second.found("gamma"), []);
  assertEquals(await second.found("leads"), []);
  assertEquals(await second.found("marked"), ["s0"]);
  // Read with nothing changed since, nothing is read again and nothing needs saving.
  await second.read(board);
  assertEquals(await second.found("marked"), ["s0"]);
  assertEquals(savedCount(await second.send({ type: "search.save" })), 1);
  assertEquals(savedCount(await second.send({ type: "search.save" })), 0);
});

Deno.test("search host saving: a board saved after the pause, not before", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store, 20);
  await subject.read(boardOf(["alpha"]));
  assertEquals(store.size, 0);
  await new Promise((resolve) => setTimeout(resolve, 60));
  await subject.host.settled();
  assertEquals(store.size, 1);
  subject.host.close();
});

Deno.test("search host saving: a board let go with its vault is saved, a removed one discarded", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  await subject.read(boardOf(["alpha"]));
  await subject.read(boardOf(["beta"]), null, OTHER);
  await subject.send({ type: "search.forget", board: BOARD, discard: false });
  assert((await store.read(VAULT, BOARD)) !== null);
  await subject.send({ type: "search.save" });
  await subject.send({ type: "search.forget", board: OTHER, discard: true });
  assertEquals(await store.read(VAULT, OTHER), null);
  assertEquals(await subject.found("alpha"), []);
  // A board forgotten and loaded again answers once more; one discarded has nothing to load.
  const loaded = await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD, OTHER] });
  assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, [BOARD]);
  assertEquals(await subject.found("alpha"), ["s0"]);
});

Deno.test("search host saving: a board already held is not loaded over", async () => {
  const store = new MemorySegmentStore();
  const old = new Subject(store);
  await old.read(boardOf(["stale"]));
  await old.send({ type: "search.save" });
  const subject = new Subject(store);
  await subject.read(boardOf(["fresh"]));
  const loaded = await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD] });
  assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, []);
  assertEquals(await subject.found("fresh"), ["s0"]);
  assertEquals(await subject.found("stale"), []);
});

Deno.test("search host saving: another board's history is read whole, not diffed", async () => {
  const store = new MemorySegmentStore();
  const first = new Subject(store);
  await first.read(boardOf(["alpha", "beta"]));
  await first.send({ type: "search.save" });
  const second = new Subject(store);
  await second.send({ type: "search.load", vault: VAULT, boards: [BOARD] });
  // The vault's board was replaced by an unrelated one under the same id (a restore from a
  // backup, a copied vault): its version shares nothing with the saved one.
  await second.read(boardOf(["zebra"]));
  assertEquals(await second.found("alpha"), []);
  assertEquals(await second.found("leads"), []);
  assertEquals(await second.found("zebra"), ["s0"]);
});

Deno.test("search host saving: a damaged or stale file is not loaded, and the board is read", async () => {
  const store = new MemorySegmentStore();
  await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3, 4]));
  const subject = new Subject(store);
  const loaded = await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD] });
  assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, []);
  await subject.read(boardOf(["alpha"]));
  assertEquals(await subject.found("alpha"), ["s0"]);
  // A file saved for another board under this one's name is refused too.
  const segment = { board: OTHER, schema: 0, version: {}, tags: "[]", connectors: [], blocks: [] };
  await store.write(VAULT, OTHER, encodeSegment({ ...segment, board: BOARD }));
  const again = await subject.send({ type: "search.load", vault: VAULT, boards: [OTHER] });
  assertEquals(again.type === "search.loaded" ? again.boards : null, []);
});

Deno.test("search host saving: a write that fails is counted honestly and tried again", async () => {
  let failing = true;
  const memory = new MemorySegmentStore();
  const store: SegmentStore = {
    read: (vault, board) => memory.read(vault, board),
    write: (vault, board, bytes) =>
      failing ? Promise.reject(new Error("disk full")) : memory.write(vault, board, bytes),
    remove: (vault, board) => memory.remove(vault, board),
    list: (vault) => memory.list(vault),
    head: (vault, board, length) => memory.head(vault, board, length),
  };
  const subject = new Subject(store);
  await subject.read(boardOf(["alpha"]));
  assertEquals((await subject.send({ type: "search.save" })).type, "search.saved");
  assertEquals(subject.replies.at(-1), { type: "search.saved", id: 3, boards: 0 });
  failing = false;
  assertEquals(await subject.send({ type: "search.save" }), {
    type: "search.saved",
    id: 4,
    boards: 1,
  });
  assert(decodeSegment(present(await memory.read(VAULT, BOARD)), BOARD) !== null);
});

Deno.test("search host saving: a store that cannot be read loads nothing and stops nothing", async () => {
  const store: SegmentStore = {
    read: () => Promise.reject(new Error("permission denied")),
    write: () => Promise.reject(new Error("permission denied")),
    remove: () => Promise.reject(new Error("permission denied")),
    list: () => Promise.reject(new Error("permission denied")),
    head: () => Promise.reject(new Error("permission denied")),
  };
  const subject = new Subject(store);
  const loaded = await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD] });
  assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, []);
  await subject.read(boardOf(["alpha"]));
  await subject.send({ type: "search.forget", board: BOARD, discard: true });
  assertEquals(await subject.found("alpha"), []);
});

Deno.test("search host saving: with no folder nothing is saved or loaded", async () => {
  const replies: (SearchReply | ErrorReply)[] = [];
  const host = new SearchHost((reply) => replies.push(reply));
  host.receive({ type: "search.load", id: 1, vault: VAULT, boards: [BOARD] }, 1);
  host.receive({ type: "search.save", id: 2 }, 2);
  await host.settled();
  assertEquals(replies, [
    { type: "search.loaded", id: 1, boards: [] },
    { type: "search.saved", id: 2, boards: 0 },
  ]);
});

Deno.test("search host saving: hostile names never reach a path or a lookup", async () => {
  await expectPrototypeUntouched(async () => {
    const store = new MemorySegmentStore();
    const subject = new Subject(store);
    for (const name of [...PATH_ESCAPES, ...PROTOTYPE_WORDS]) {
      const load = await subject.send({ type: "search.load", vault: name, boards: [BOARD] });
      assertEquals(load.type, "error");
      const read = await subject.send({
        type: "search.board",
        board: BOARD,
        vault: name,
        state: boardOf(["alpha"]).document.exportSnapshot(),
        only: null,
      });
      assertEquals(read.type, "error");
      assertEquals((await subject.send({ type: "search.start", folder: 5 })).type, "error");
    }
    assertEquals(store.size, 0);
  });
});

/**
 * Bytes that fail as they are read, as a disk failing under the read might.
 */
class FailingBytes extends Uint8Array {
  override get length(): number {
    throw new Error("the disk failed");
  }
}

Deno.test("search host saving: a load that fails partway is answered with the failure", async () => {
  const store = new MemorySegmentStore();
  const failing: SegmentStore = {
    read: () => Promise.resolve(new FailingBytes(64)),
    write: (vault, board, bytes) => store.write(vault, board, bytes),
    remove: (vault, board) => store.remove(vault, board),
    list: (vault) => store.list(vault),
    head: (vault, board, length) => store.head(vault, board, length),
  };
  const subject = new Subject(failing);
  const reply = await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD] });
  assertEquals(reply.type, "error");
  assert(reply.type === "error" && reply.code === "handler_failed");
  // The queue moves on: the next request is answered.
  await subject.read(boardOf(["alpha"]));
  assertEquals(await subject.found("alpha"), ["s0"]);
});
