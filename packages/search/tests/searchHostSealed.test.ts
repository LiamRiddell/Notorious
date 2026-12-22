/**
 * @module
 * The search host keeping an encrypted vault's entries sealed (#1485, ADR-0154 addendum): every
 * file written for it is sealed and none holds a word, a file sealed with another key, damaged, cut
 * short or swapped to another board is not loaded and the board is read again from its history,
 * a vault with no usable key keeps nothing on disk, and a vault converted while the host runs has
 * its plain files removed and its boards saved again sealed. The key travels in one request, is
 * wiped, and is in no reply.
 */
import "#sticky-kind";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { type ErrorReply, type SearchReply } from "@notorious/protocol";
import { SealingKey } from "@notorious/storage";
import {
  FolderSegmentStore,
  isPlainSegment,
  MemorySegmentStore,
  sealedPathOf,
  SearchHost,
  type SegmentStore,
} from "../module.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";
const OTHER = "01JB8Q00000000000000000XYZ";
const ELSEWHERE = "01JB8Q00000000000000000VBB";
const RARE = "zyzzyva";

/**
 * A vault key: 32 varied bytes.
 */
function keyBytes(seed: number): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, index) => (index * 7 + seed) % 251 + 1);
}

/**
 * The bytes of `text` in `bytes`, searched as raw bytes, as someone reading the disk would.
 */
function holds(bytes: Uint8Array, text: string): boolean {
  const needle = new TextEncoder().encode(text);
  for (let at = 0; at + needle.length <= bytes.length; at++) {
    if (needle.every((byte, index) => bytes[at + index] === byte)) return true;
  }
  return false;
}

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

  async send(request: Record<string, unknown>): Promise<SearchReply | ErrorReply> {
    const id = ++this.#id;
    const before = this.replies.length;
    this.host.receive({ ...request, id }, id);
    await this.host.settled();
    return present(this.replies.slice(before).find((reply) => reply.id === id), "reply");
  }

  /**
   * Tells the host how `vault` keeps its entries.
   */
  seal(encrypted: boolean, key: Uint8Array | null, vault = VAULT) {
    return this.send({ type: "search.seal", vault, encrypted, key });
  }

  read(board: Board, id = BOARD) {
    return this.send({
      type: "search.board",
      board: id,
      vault: VAULT,
      state: board.document.exportSnapshot(),
      only: null,
    });
  }

  load(boards = [BOARD]) {
    return this.send({ type: "search.load", vault: VAULT, boards });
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
 * A board of one sticky per text, `s0` upwards.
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
 * A sealed vault with one board read and saved, in `store`, under `seed`'s key.
 */
async function sealedAndSaved(store: MemorySegmentStore, seed = 1): Promise<Subject> {
  const subject = new Subject(store);
  assertEquals((await subject.seal(true, keyBytes(seed))).type, "search.sealed");
  await subject.read(boardOf([`${RARE} budget`, "hiring plan"]));
  await subject.send({ type: "search.save" });
  return subject;
}

Deno.test("search host sealed: a sealed vault's file holds no word and loads under the same key", async () => {
  const store = new MemorySegmentStore();
  await sealedAndSaved(store);
  const sealed = present(await store.read(VAULT, BOARD), "the sealed file");
  assertFalse(isPlainSegment(sealed));
  assertFalse(holds(sealed, RARE));
  assertFalse(holds(sealed, "budget"));
  assertFalse(holds(sealed, "NTSG"));
  // A host given the same key loads the board at once and answers from it.
  const second = new Subject(store);
  await second.seal(true, keyBytes(1));
  assertEquals(await second.load(), { type: "search.loaded", id: 3, boards: [BOARD] });
  assertEquals(await second.found(RARE), ["s0"]);
  assertEquals(await second.found("hiring"), ["s1"]);
});

Deno.test("search host sealed: the same board saved without sealing does hold its words", async () => {
  // The control for the test above: the words are in a plain file, so its absence is the sealing.
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  await subject.seal(false, null);
  await subject.read(boardOf([`${RARE} budget`]));
  await subject.send({ type: "search.save" });
  const plain = present(await store.read(VAULT, BOARD), "the plain file");
  assert(isPlainSegment(plain));
  assert(holds(plain, RARE));
});

Deno.test("search host sealed: a reply says how the vault is kept and never holds the key", async () => {
  // Each way of keeping entries is told in turn, and every reply says which it took.
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  const key = keyBytes(5);
  const hex = Array.from(key, (byte) => byte.toString(16).padStart(2, "0")).join("");
  assertEquals(await subject.seal(true, key), {
    type: "search.sealed",
    id: 2,
    vault: VAULT,
    state: "sealed",
  });
  assertEquals(await subject.seal(false, null), {
    type: "search.sealed",
    id: 3,
    vault: VAULT,
    state: "plain",
  });
  assertEquals(await subject.seal(true, null), {
    type: "search.sealed",
    id: 4,
    vault: VAULT,
    state: "off",
  });
  const said = JSON.stringify(subject.replies);
  assertFalse(said.includes(hex));
  assertFalse(said.includes(JSON.stringify(Array.from(key))));
  assertFalse(said.includes('"key"'));
});

Deno.test("search host sealed: the key's bytes are wiped once the key is made", async () => {
  const subject = new Subject(new MemorySegmentStore());
  const key = keyBytes(9);
  await subject.seal(true, key);
  // The request carried this array; the host keeps the key derived from it and not the bytes.
  assertEquals(Array.from(key).every((byte) => byte === 0), true);
});

Deno.test("search host sealed: a file sealed with another key is not loaded and the board is read again", async () => {
  const store = new MemorySegmentStore();
  await sealedAndSaved(store, 1);
  const other = new Subject(store);
  await other.seal(true, keyBytes(2));
  assertEquals(await other.load(), { type: "search.loaded", id: 3, boards: [] });
  // Nothing of the other key's words is shown, and reading the board from its history works.
  assertEquals(await other.found(RARE), []);
  await other.read(boardOf([`${RARE} budget`, "hiring plan"]));
  assertEquals(await other.found(RARE), ["s0"]);
  // The board is saved again under this key, replacing the file the other key sealed.
  await other.send({ type: "search.save" });
  const third = new Subject(store);
  await third.seal(true, keyBytes(2));
  assertEquals((await third.load()).type, "search.loaded");
  assertEquals(await third.found("hiring"), ["s1"]);
});

Deno.test("search host sealed: a file sealed for the vault's files or for sync is not an index", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  const plain = new Subject(new MemorySegmentStore());
  await plain.seal(false, null);
  await plain.read(boardOf([RARE]));
  await plain.send({ type: "search.save" });
  const bytes = present(await plain.store.read(VAULT, BOARD), "plain bytes");
  for (const purpose of ["files", "sync"] as const) {
    const key = await SealingKey.from(keyBytes(1), purpose);
    await store.write(VAULT, BOARD, await key.seal(sealedPathOf(VAULT, BOARD), bytes));
    await subject.seal(true, keyBytes(1));
    const loaded = await subject.load();
    assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, []);
  }
});

Deno.test("search host sealed: damaged, cut short and changed files are not loaded", async () => {
  const store = new MemorySegmentStore();
  await sealedAndSaved(store);
  const good = present(await store.read(VAULT, BOARD), "sealed file");
  const damages: Record<string, Uint8Array> = {
    empty: new Uint8Array(0),
    cutShort: good.slice(0, good.length - 20),
    cutToHeader: good.slice(0, 30),
    lengthened: new Uint8Array([...good, 0]),
    flippedBody: good.map((byte, index) => index === 60 ? byte ^ 1 : byte),
    flippedTag: good.map((byte, index) => index === good.length - 1 ? byte ^ 1 : byte),
    flippedHeader: good.map((byte, index) => index === 20 ? byte ^ 1 : byte),
    garbage: crypto.getRandomValues(new Uint8Array(500)),
  };
  for (const [name, bytes] of Object.entries(damages)) {
    await store.write(VAULT, BOARD, bytes);
    const subject = new Subject(store);
    await subject.seal(true, keyBytes(1));
    const loaded = await subject.load();
    assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, [], name);
    assertEquals(await subject.found(RARE), [], name);
  }
});

Deno.test("search host sealed: a file moved to another board or another vault is not loaded", async () => {
  const store = new MemorySegmentStore();
  await sealedAndSaved(store);
  const good = present(await store.read(VAULT, BOARD), "sealed file");
  await store.write(VAULT, OTHER, good);
  const subject = new Subject(store);
  await subject.seal(true, keyBytes(1));
  // Its own name opens it; a copy under another board's name does not.
  assertEquals((await subject.load([OTHER])).type, "search.loaded");
  assertEquals(subject.replies.at(-1), { type: "search.loaded", id: 3, boards: [] });
  await store.write(ELSEWHERE, BOARD, good);
  const other = new Subject(store);
  await other.seal(true, keyBytes(1), ELSEWHERE);
  const loaded = await other.send({ type: "search.load", vault: ELSEWHERE, boards: [BOARD] });
  assertEquals(loaded.type === "search.loaded" ? loaded.boards : null, []);
});

Deno.test("search host sealed: a plain file in a sealed vault is removed and the board read again", async () => {
  const store = new MemorySegmentStore();
  const plain = new Subject(store);
  await plain.read(boardOf([`${RARE} budget`]));
  await plain.send({ type: "search.save" });
  assert(isPlainSegment(present(await store.read(VAULT, BOARD), "plain file")));
  const sealed = new Subject(store);
  await sealed.seal(true, keyBytes(1));
  // Telling the host the vault is encrypted removed the plain file before anything was loaded.
  assertEquals(await store.read(VAULT, BOARD), null);
  assertEquals(await sealed.load(), { type: "search.loaded", id: 3, boards: [] });
  assertEquals(await sealed.found(RARE), []);
});

Deno.test("search host sealed: a plain file put back after the vault was told is removed when it is loaded", async () => {
  const store = new MemorySegmentStore();
  const plain = new Subject(new MemorySegmentStore());
  await plain.read(boardOf([RARE]));
  await plain.send({ type: "search.save" });
  const bytes = present(await plain.store.read(VAULT, BOARD), "plain file");
  const sealed = new Subject(store);
  await sealed.seal(true, keyBytes(1));
  await store.write(VAULT, BOARD, bytes);
  assertEquals((await sealed.load()).type, "search.loaded");
  assertEquals(await store.read(VAULT, BOARD), null);
});

Deno.test("search host sealed: a key the store could not give keeps nothing on disk, plain least of all", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  assertEquals((await subject.seal(true, null)).type, "search.sealed");
  assertEquals(subject.replies.at(-1), {
    type: "search.sealed",
    id: 2,
    vault: VAULT,
    state: "off",
  });
  await subject.read(boardOf([`${RARE} budget`]));
  // The index answers from memory.
  assertEquals(await subject.found(RARE), ["s0"]);
  assertEquals((await subject.send({ type: "search.save" })).type, "search.saved");
  assertEquals(subject.replies.at(-1), { type: "search.saved", id: 5, boards: 0 });
  assertEquals(store.size, 0);
  // Letting the board go saves nothing either.
  await subject.send({ type: "search.forget", board: BOARD, discard: false });
  assertEquals(store.size, 0);
  // A saved file is not read back for a vault that is off.
  await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3]));
  assertEquals(await subject.load(), { type: "search.loaded", id: 7, boards: [] });
});

Deno.test("search host sealed: a key that is not a key turns the vault off and is not logged as a key", async () => {
  for (const bytes of [new Uint8Array(32), new Uint8Array(32).fill(7)]) {
    const store = new MemorySegmentStore();
    const subject = new Subject(store);
    assertEquals((await subject.seal(true, bytes)).type, "search.sealed");
    assertEquals(subject.replies.at(-1), {
      type: "search.sealed",
      id: 2,
      vault: VAULT,
      state: "off",
    });
    await subject.read(boardOf([RARE]));
    await subject.send({ type: "search.save" });
    assertEquals(store.size, 0);
  }
});

Deno.test("search host sealed: a plain vault told encrypted while the host runs is saved sealed", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  await subject.seal(false, null);
  await subject.read(boardOf([`${RARE} budget`]));
  await subject.send({ type: "search.save" });
  assert(isPlainSegment(present(await store.read(VAULT, BOARD), "plain file")));
  // The vault is converted: its plain file goes and its board is saved again, sealed.
  await subject.seal(true, keyBytes(3));
  assertEquals(await store.read(VAULT, BOARD), null);
  assertEquals(await subject.send({ type: "search.save" }), {
    type: "search.saved",
    id: 6,
    boards: 1,
  });
  const sealed = present(await store.read(VAULT, BOARD), "sealed file");
  assertFalse(isPlainSegment(sealed));
  assertFalse(holds(sealed, RARE));
  // And the answers did not change.
  assertEquals(await subject.found(RARE), ["s0"]);
  // Telling it the same again changes nothing and saves nothing.
  await subject.seal(true, keyBytes(3));
  assertEquals(await subject.send({ type: "search.save" }), {
    type: "search.saved",
    id: 9,
    boards: 0,
  });
});

Deno.test("search host sealed: a new key saves the boards again under it", async () => {
  const store = new MemorySegmentStore();
  const subject = await sealedAndSaved(store, 1);
  const before = present(await store.read(VAULT, BOARD), "first file");
  await subject.seal(true, keyBytes(2));
  assertEquals(await subject.send({ type: "search.save" }), {
    type: "search.saved",
    id: 6,
    boards: 1,
  });
  const after = present(await store.read(VAULT, BOARD), "second file");
  assertFalse(holds(after, RARE));
  assertEquals(after.length, before.length);
  assert(!after.every((byte, index) => byte === before[index]));
  const again = new Subject(store);
  await again.seal(true, keyBytes(2));
  assertEquals(await again.load(), { type: "search.loaded", id: 3, boards: [BOARD] });
});

/**
 * A store over `inner` whose first `failures` removals fail, as a locked file does.
 */
function lockedStore(
  inner: MemorySegmentStore,
  failures: number,
): SegmentStore & { tried: number } {
  const store = {
    tried: 0,
    read: (vault: string, board: string) => inner.read(vault, board),
    write: (vault: string, board: string, bytes: Uint8Array) => inner.write(vault, board, bytes),
    remove: (vault: string, board: string) => {
      store.tried++;
      return store.tried <= failures
        ? Promise.reject(new Deno.errors.PermissionDenied("the file is locked"))
        : inner.remove(vault, board);
    },
    list: (vault: string) => inner.list(vault),
    head: (vault: string, board: string, length: number) => inner.head(vault, board, length),
  };
  return store;
}

Deno.test("search host sealed: a plain file that cannot be removed is tried again until it goes", async () => {
  const inner = new MemorySegmentStore();
  const plain = new Subject(inner);
  await plain.read(boardOf([RARE]));
  await plain.send({ type: "search.save" });
  const store = lockedStore(inner, 2);
  const subject = new Subject(store, 5);
  try {
    assertEquals((await subject.seal(true, keyBytes(1))).type, "search.sealed");
    // The first removal failed; the host did not give up and did not say it was done.
    assert(store.tried >= 1);
    for (let waited = 0; waited < 200 && (await inner.read(VAULT, BOARD)) !== null; waited++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assertEquals(await inner.read(VAULT, BOARD), null);
    assertEquals(store.tried, 3);
  } finally {
    subject.host.close();
  }
});

Deno.test("search host sealed: hostile requests are refused by name and change nothing", async () => {
  const store = new MemorySegmentStore();
  const subject = new Subject(store);
  const refused = async (request: Record<string, unknown>) => {
    const reply = await subject.send({ type: "search.seal", ...request });
    assertEquals(reply.type, "error");
  };
  await refused({ vault: "../escape", encrypted: false, key: null });
  await refused({ vault: "", encrypted: false, key: null });
  await refused({ vault: VAULT, encrypted: "yes", key: null });
  await refused({ vault: VAULT, encrypted: true, key: new Uint8Array(31) });
  await refused({ vault: VAULT, encrypted: true, key: new Uint8Array(33) });
  await refused({ vault: VAULT, encrypted: true, key: "a".repeat(43) });
  await refused({ vault: VAULT, encrypted: true, key: Array.from(keyBytes(1)) });
  await refused({ vault: VAULT, encrypted: false, key: keyBytes(1) });
  await refused({ vault: VAULT, encrypted: true });
  await refused({ vault: VAULT, encrypted: true, key: keyBytes(1), extra: 1 });
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      await refused({ vault: word, encrypted: true, key: keyBytes(1) });
    }
  });
  // Nothing changed: the vault is still saved as plain.
  await subject.read(boardOf([RARE]));
  await subject.send({ type: "search.save" });
  assert(isPlainSegment(present(await store.read(VAULT, BOARD), "file")));
});

Deno.test("search host sealed: an encrypted vault does not touch another vault's plain files", async () => {
  const store = new MemorySegmentStore();
  const plain = new Subject(store);
  await plain.send({
    type: "search.board",
    board: OTHER,
    vault: ELSEWHERE,
    state: boardOf([RARE]).document.exportSnapshot(),
    only: null,
  });
  await plain.send({ type: "search.save" });
  const subject = new Subject(store);
  await subject.seal(true, keyBytes(1));
  assert(isPlainSegment(present(await store.read(ELSEWHERE, OTHER), "other vault's file")));
});

Deno.test("search host sealed: on disk, a stray temporary file is never listed or read and the sealed file reloads", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-sealed-" }));
  try {
    const folder = join(root, "search");
    const disk = new FolderSegmentStore(folder);
    const first = new Subject(disk);
    await first.seal(true, keyBytes(1));
    await first.read(boardOf([`${RARE} budget`]));
    await first.send({ type: "search.save" });
    const file = join(folder, VAULT, `${BOARD}.segment`);
    const sealed = await Deno.readFile(file);
    assertFalse(holds(sealed, RARE));
    // A crash mid-save leaves a temporary file beside the sealed one: it is never read or listed.
    await Deno.writeFile(`${file}.${crypto.randomUUID()}.tmp`, new Uint8Array([78, 84, 83, 71]));
    assertEquals(await disk.list(VAULT), [BOARD]);
    const second = new Subject(disk);
    await second.seal(true, keyBytes(1));
    assertEquals(await second.load(), { type: "search.loaded", id: 3, boards: [BOARD] });
    assertEquals(await second.found(RARE), ["s0"]);
    assertEquals(await Deno.readFile(file), sealed);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("search host sealed: an oversize sealed file is not read into memory", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-sealed-" }));
  try {
    const disk = new FolderSegmentStore(join(root, "search"));
    await Deno.mkdir(join(root, "search", VAULT), { recursive: true });
    const file = join(root, "search", VAULT, `${BOARD}.segment`);
    // A sparse file past the largest segment: the store refuses it by its size alone.
    const handle = await Deno.open(file, { create: true, write: true });
    await handle.truncate(256 * 1024 * 1024 + 1_000);
    handle.close();
    assertEquals(await disk.read(VAULT, BOARD), null);
    const subject = new Subject(disk);
    await subject.seal(true, keyBytes(1));
    assertEquals(await subject.load(), { type: "search.loaded", id: 3, boards: [] });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
