/**
 * @module
 * Search through pointers (#1675, ADR-0414 §8): a content document's rows are entries of their
 * own, found once and listed under every block in scope that points at the document; an agent's
 * scope never reaches a block outside it, and a forged pointer in one board's index attributes
 * nothing elsewhere. Entries are saved, let go when idle and loaded again on query, a vault's
 * versions say which assets need reading again, a full disk keeps the entries held, and hostile
 * keys and ids are refused or kept as plain names.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PATH_ESCAPES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ErrorReply,
  MAX_SEARCH_CONTENT_ENTRIES,
  MAX_SEARCH_CONTENT_TEXT,
  type SearchAnswerReply,
  type SearchReply,
} from "@notorious/protocol";
import { BOARD_SCHEMA } from "@notorious/model";
import { encodeSegment, MemorySegmentStore, SearchHost, type SegmentStore } from "../module.ts";
import { isPlainSearchFile } from "../src/contentSegment.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD_A = "01JB8Q00000000000000000BEN";
const BOARD_B = "01JB8Q00000000000000000XYZ";
const DATASET = "01JB8Q0000000000000000DATA";
const NOTES = "01JB8Q0000000000000000NTES";

/**
 * A host over `store`, its replies, and a counter of requests.
 */
class Subject {
  readonly replies: (SearchReply | ErrorReply)[] = [];
  readonly host: SearchHost;
  #id = 0;

  constructor(readonly store: SegmentStore = new MemorySegmentStore(), contentIdleMs = 60_000) {
    this.host = new SearchHost((reply) => this.replies.push(reply), {
      openStore: () => store,
      savePauseMs: 60_000,
      contentIdleMs,
    });
    this.send({ type: "search.start", folder: "/app data/search" });
  }

  /**
   * Sends a request with the next id and answers its reply once the host has settled.
   */
  async send(request: Record<string, unknown>): Promise<SearchReply | ErrorReply> {
    const id = ++this.#id;
    const before = this.replies.length;
    this.host.receive({ ...request, id }, id);
    await this.host.settled();
    return present(this.replies.slice(before).find((reply) => reply.id === id), "reply");
  }

  /**
   * Sets blocks on `board`, each `[id, kind, pointer]`.
   */
  blocks(
    board: string,
    blocks: readonly [string, string, string | null][],
    removed: string[] = [],
  ) {
    return this.send({
      type: "search.blocks",
      board,
      set: blocks.map(([id, kind, pointer]) => ({
        id,
        kind,
        title: "",
        text: "",
        ...(pointer === null ? {} : { assets: [pointer] }),
      })),
      removed,
    });
  }

  /**
   * Sets an asset's entries, each `[key, text]`.
   */
  content(asset: string, set: readonly [string, string][], options: {
    replace?: boolean;
    removed?: string[];
    version?: string;
  } = {}) {
    return this.send({
      type: "search.content",
      vault: VAULT,
      asset,
      version: options.version ?? "v1",
      replace: options.replace ?? false,
      set: set.map(([key, text]) => ({ key, text })),
      removed: options.removed ?? [],
    });
  }

  /**
   * How many blocks the derived pointer table says point at `asset`.
   */
  async places(asset: string): Promise<number> {
    const reply = await this.send({ type: "search.places", asset });
    return reply.type === "search.places.answer" ? reply.places.length : -1;
  }

  async query(query: string, boards: string[] | null = null): Promise<SearchAnswerReply> {
    const reply = await this.send({ type: "search.query", query, limit: 50, boards, kinds: null });
    assert(reply.type === "search.answer", JSON.stringify(reply));
    return reply;
  }
}

/**
 * Saves `board`'s entries in `store` as the host writes them once it has read the board's index:
 * each block `[id, kind, pointer]` with no words, and its pointers at the board's version.
 */
async function savedBoard(
  store: SegmentStore,
  board: string,
  blocks: readonly [string, string, string | null][],
): Promise<void> {
  const bytes = encodeSegment({
    board,
    schema: BOARD_SCHEMA,
    version: { "1": 4 },
    tags: "[]",
    connectors: [],
    blocks: blocks.map(([id, kind, asset]) => ({
      id,
      kind,
      words: [],
      counts: [],
      ...(asset === null ? {} : { assets: [asset] }),
    })),
  });
  await store.write(VAULT, board, bytes);
}

/**
 * A subject with a dataset shown on board A and board B, both of `VAULT` and loaded from their
 * saved entries, with two rows.
 */
async function datasetOnTwoBoards(
  store: SegmentStore = new MemorySegmentStore(),
): Promise<Subject> {
  await savedBoard(store, BOARD_A, [["t1", "table", DATASET], ["n1", "note", null]]);
  await savedBoard(store, BOARD_B, [["t2", "table", DATASET]]);
  const subject = new Subject(store);
  await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD_A, BOARD_B] });
  assertEquals(await subject.places(DATASET), 2);
  await subject.content(DATASET, [["r1", "harbor budget"], ["r2", "lighthouse keeper"]]);
  return subject;
}

Deno.test("search content: a word in a dataset on two boards is found once and listed under both", async () => {
  const subject = await datasetOnTwoBoards();
  const answer = await subject.query("harbor");
  assertEquals(answer.hits, []);
  assertEquals(answer.pointedTotal, 1);
  assertEquals(answer.pointed.length, 1);
  const [hit] = answer.pointed;
  assertEquals(hit?.asset, DATASET);
  assertEquals(hit?.entry, "r1");
  assertEquals(hit?.blocks, [
    { board: BOARD_A, id: "t1", kind: "table" },
    { board: BOARD_B, id: "t2", kind: "table" },
  ]);
  assert(answer.words.includes("harbor"));
  // The word being typed finds longer words in the entries too.
  assertEquals((await subject.query("lightho")).pointed[0]?.entry, "r2");
  subject.host.close();
});

Deno.test("search content: an agent scoped to one board never sees a block outside it", async () => {
  const subject = await datasetOnTwoBoards();
  await subject.blocks(BOARD_B, [["d1", "doc", NOTES]]);
  await subject.content(NOTES, [["document", "harbor minutes"]]);
  const scoped = await subject.query("harbor", [BOARD_A]);
  assertEquals(scoped.pointed.map((hit) => hit.asset), [DATASET]);
  assertEquals(scoped.pointed[0]?.blocks, [{ board: BOARD_A, id: "t1", kind: "table" }]);
  assertEquals(scoped.pointedTotal, 1);
  // A scope of no board finds nothing at all.
  const none = await subject.query("harbor", []);
  assertEquals([none.pointed, none.pointedTotal], [[], 0]);
  // Narrowed to kinds, only the blocks of those kinds are listed.
  const reply = await subject.send({
    type: "search.query",
    query: "harbor",
    limit: 50,
    boards: null,
    kinds: ["doc"],
  });
  assert(reply.type === "search.answer");
  assertEquals(reply.pointed.map((hit) => hit.asset), [NOTES]);
  subject.host.close();
});

Deno.test("search content: a forged pointer in one index attributes nothing elsewhere", async () => {
  const subject = await datasetOnTwoBoards();
  // Board B's index names board A's notes, which only board A shows.
  await subject.blocks(BOARD_A, [["d1", "doc", NOTES]]);
  await subject.content(NOTES, [["document", "salary figures"]]);
  await subject.blocks(BOARD_B, [["forged", "doc", NOTES]]);
  const onA = await subject.query("salary", [BOARD_A]);
  assertEquals(onA.pointed[0]?.blocks, [{ board: BOARD_A, id: "d1", kind: "doc" }]);
  // Re-pointed and removed on board B, board A's attribution is as it was.
  await subject.blocks(BOARD_B, [["forged", "doc", DATASET]]);
  await subject.blocks(BOARD_B, [], ["forged"]);
  const after = await subject.query("salary");
  assertEquals(after.pointed[0]?.blocks, [{ board: BOARD_A, id: "d1", kind: "doc" }]);
  // A board forgotten takes its pointers with it, and only its own.
  await subject.send({ type: "search.forget", board: BOARD_B, discard: false });
  assertEquals((await subject.query("harbor")).pointed[0]?.blocks, [
    { board: BOARD_A, id: "t1", kind: "table" },
  ]);
  subject.host.close();
});

Deno.test("search content: an asset no block points at is never answered", async () => {
  const subject = new Subject();
  await subject.content(DATASET, [["r1", "orphan harbor"]]);
  const answer = await subject.query("harbor");
  assertEquals([answer.pointed, answer.pointedTotal], [[], 0]);
  subject.host.close();
});

Deno.test("search content: rows are replaced, removed and set again by key", async () => {
  const subject = await datasetOnTwoBoards();
  await subject.content(DATASET, [["r1", "tugboat"]], { removed: ["r2"] });
  assertEquals((await subject.query("harbor")).pointed, []);
  assertEquals((await subject.query("lighthouse")).pointed, []);
  assertEquals((await subject.query("tugboat")).pointed[0]?.entry, "r1");
  // Replaced whole, the rows not sent again are gone.
  const reply = await subject.content(DATASET, [["r9", "ferry"]], { replace: true });
  assertEquals(reply.type === "search.contentIndexed" ? [reply.asset, reply.entries] : null, [
    DATASET,
    1,
  ]);
  assertEquals((await subject.query("tugboat")).pointed, []);
  // Removed and set in one message, an entry ends up set.
  await subject.content(DATASET, [["r9", "barge"]], { removed: ["r9"] });
  assertEquals((await subject.query("barge")).pointed[0]?.entry, "r9");
  subject.host.close();
});

Deno.test("search content: one asset's text is capped, and the entries past the cap are not kept", async () => {
  const subject = await datasetOnTwoBoards();
  const half = "harbor ".repeat(Math.ceil(MAX_SEARCH_CONTENT_TEXT / 2 / 7));
  const reply = await subject.content(DATASET, [
    ["a", half],
    ["b", `${half} tailword`],
    ["c", "lateword"],
  ], { replace: true });
  assertEquals(reply.type === "search.contentIndexed" ? reply.entries : -1, 2);
  assertEquals((await subject.query("tailword")).pointed, []);
  assertEquals((await subject.query("lateword")).pointed, []);
  subject.host.close();
});

Deno.test("search content: entries are saved, let go when idle and loaded again on query", async () => {
  const store = new MemorySegmentStore();
  const subject = await datasetOnTwoBoards(store);
  assertEquals((await subject.send({ type: "search.save" })).type, "search.saved");
  assertEquals(subject.host.heldAssets, [DATASET]);
  subject.host.releaseIdle();
  // Used within the idle time, the asset stays held.
  assertEquals(subject.host.heldAssets, [DATASET]);
  subject.host.close();

  const idle = new Subject(store, 0);
  await idle.send({ type: "search.load", vault: VAULT, boards: [BOARD_A, BOARD_B] });
  assertEquals(idle.host.heldAssets, []);
  // The board's saved entries brought its pointers back, and the query loads the dataset.
  const answer = await idle.query("harbor");
  assertEquals(answer.pointed[0]?.blocks.map((block) => block.board), [BOARD_A, BOARD_B]);
  assertEquals(idle.host.heldAssets, [DATASET]);
  idle.host.releaseIdle();
  assertEquals(idle.host.heldAssets, []);
  idle.host.close();
});

Deno.test("search content: which assets need reading again is told from the versions", async () => {
  const store = new MemorySegmentStore();
  const subject = await datasetOnTwoBoards(store);
  const stale = (assets: [string, string][]) =>
    subject.send({
      type: "search.contentStale",
      vault: VAULT,
      assets: assets.map(([asset, version]) => ({ asset, version })),
    });
  const first = await stale([[DATASET, "v1"], [NOTES, "v1"]]);
  assertEquals(first.type === "search.stale" ? first.assets : null, [NOTES]);
  const changed = await stale([[DATASET, "v2"]]);
  assertEquals(changed.type === "search.stale" ? changed.assets : null, [DATASET]);
  await subject.send({ type: "search.save" });
  subject.host.close();
  // A new host answers from the versions file alone.
  const again = new Subject(store);
  const reply = await again.send({
    type: "search.contentStale",
    vault: VAULT,
    assets: [{ asset: DATASET, version: "v1" }, {
      asset: DATASET.replace("A", "B"),
      version: "v1",
    }],
  });
  assertEquals(reply.type === "search.stale" ? reply.assets : null, [DATASET.replace("A", "B")]);
  // Forgotten, the asset needs reading again and its file is gone.
  await again.send({ type: "search.contentForget", vault: VAULT, asset: DATASET });
  const after = await again.send({
    type: "search.contentStale",
    vault: VAULT,
    assets: [{ asset: DATASET, version: "v1" }],
  });
  assertEquals(after.type === "search.stale" ? after.assets : null, [DATASET]);
  assertEquals(await store.read(VAULT, DATASET), null);
  again.host.close();
});

Deno.test("search content: a damaged file is read again, never trusted in part", async () => {
  const store = new MemorySegmentStore();
  const subject = await datasetOnTwoBoards(store);
  await subject.send({ type: "search.save" });
  subject.host.close();
  const saved = present(await store.read(VAULT, DATASET), "saved entries");
  await store.write(VAULT, DATASET, saved.subarray(0, saved.length - 3));
  const again = new Subject(store);
  await again.send({ type: "search.load", vault: VAULT, boards: [BOARD_A] });
  assertEquals(await again.places(DATASET), 1);
  assertEquals((await again.query("harbor")).pointed, []);
  const reply = await again.send({
    type: "search.contentStale",
    vault: VAULT,
    assets: [{ asset: DATASET, version: "v1" }],
  });
  assertEquals(reply.type === "search.stale" ? reply.assets : null, [DATASET]);
  again.host.close();
});

/**
 * A store whose writes fail while `full` is true, as a full disk's do.
 */
class FullDisk extends MemorySegmentStore {
  full = true;

  override write(vault: string, board: string, bytes: Uint8Array): Promise<void> {
    if (this.full) return Promise.reject(new Deno.errors.WriteZero("the disk is full"));
    return super.write(vault, board, bytes);
  }
}

Deno.test("search content: on a full disk the entries stay held and are saved once there is room", async () => {
  const store = new FullDisk();
  store.full = false;
  await savedBoard(store, BOARD_A, [["t1", "table", DATASET]]);
  store.full = true;
  const subject = new Subject(store, 0);
  await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD_A] });
  await subject.content(DATASET, [["r1", "harbor"]]);
  await subject.send({ type: "search.save" });
  subject.host.releaseIdle();
  assertEquals(subject.host.heldAssets, [DATASET]);
  assertEquals((await subject.query("harbor")).pointed.length, 1);
  store.full = false;
  await subject.send({ type: "search.save" });
  assert((await store.read(VAULT, DATASET)) !== null);
  subject.host.releaseIdle();
  assertEquals(subject.host.heldAssets, []);
  subject.host.close();
});

Deno.test("search content: a sealed vault's entries and versions hold no word on disk", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  const key = Uint8Array.from({ length: 32 }, (_, index) => (index * 7 + 3) % 251 + 1);
  assertEquals(
    (await subject.send({ type: "search.seal", vault: VAULT, encrypted: true, key })).type,
    "search.sealed",
  );
  await subject.send({ type: "search.load", vault: VAULT, boards: [BOARD_A] });
  await subject.blocks(BOARD_A, [["t1", "table", DATASET]]);
  await subject.content(DATASET, [["r1", "zyzzyva"]]);
  await subject.send({ type: "search.save" });
  for (const name of [DATASET, VAULT]) {
    const bytes = present(await store.read(VAULT, name), name);
    assertEquals(isPlainSearchFile(bytes), false);
    assertEquals(new TextDecoder().decode(bytes).includes("zyzzyva"), false);
  }
  subject.host.close();
});

Deno.test("search content: hostile ids and oversized messages are refused, and keys are names", async () => {
  const subject = await datasetOnTwoBoards();
  // Each change makes an otherwise good message one the schema refuses.
  const refused = [
    { asset: "__proto__" },
    { asset: DATASET.toLowerCase() },
    { vault: PATH_ESCAPES[0] },
    { version: "../escape" },
    {
      set: Array.from(
        { length: MAX_SEARCH_CONTENT_ENTRIES + 1 },
        (_, at) => ({ key: `k${at}`, text: "" }),
      ),
    },
    { set: [{ key: "a/b", text: "x" }] },
    { set: [{ key: "ok", text: "x", extra: 1 }] },
  ];
  for (const change of refused) {
    const reply = await subject.send({
      type: "search.content",
      vault: VAULT,
      asset: DATASET,
      version: "v1",
      replace: false,
      set: [],
      removed: [],
      ...change,
    });
    assertEquals(reply.type, "error", JSON.stringify(change).slice(0, 80));
  }
  // Keys named like a prototype's fields are rows like any other.
  await expectPrototypeUntouched(async () => {
    await subject.content(DATASET, PROTOTYPE_WORDS.map((word) => [word, `${word} harbor`]));
    const keys = (await subject.query("harbor")).pointed.map((hit) => hit.entry);
    for (const word of PROTOTYPE_WORDS) assert(keys.includes(word), word);
  });
  subject.host.close();
});
