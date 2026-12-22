/**
 * @module
 * The store that seals an encrypted vault's saved entries (#1485): a round trip, the path bound
 * into the seal, and the refusal of every file that is not the one sealed: another key, another
 * purpose, another board, cut short, changed or not sealed at all.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { SealedFileError, SealingKey, SealKeyError } from "@notorious/storage";
import {
  isSealedRefusal,
  MemorySegmentStore,
  sealedPathOf,
  SealedSegmentStore,
} from "../module.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * 32 varied bytes for a key.
 */
function keyBytes(seed: number): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, index) => (index * 11 + seed) % 241 + 1);
}

/**
 * A sealed store over a fresh memory store, with the memory store.
 */
async function sealed(seed = 1): Promise<{ store: SealedSegmentStore; inner: MemorySegmentStore }> {
  const inner = new MemorySegmentStore();
  const key = await SealingKey.from(keyBytes(seed), "caches");
  return { store: new SealedSegmentStore(inner, key), inner };
}

Deno.test("sealed segment store: bytes are sealed on write and opened on read", async () => {
  const { store, inner } = await sealed();
  const bytes = new TextEncoder().encode("a rare word: zyzzyva");
  await store.write(VAULT, BOARD, bytes);
  const onDisk = await inner.read(VAULT, BOARD);
  assert(onDisk !== null && onDisk.length === bytes.length + 52);
  assertFalse(new TextDecoder().decode(onDisk).includes("zyzzyva"));
  assertEquals(await store.read(VAULT, BOARD), bytes);
  // Replaced whole, with a fresh nonce: the same bytes seal to different files.
  await store.write(VAULT, BOARD, bytes);
  assert(!(await inner.read(VAULT, BOARD))?.every((byte, index) => byte === onDisk[index]));
  assertEquals(await store.read(VAULT, BOARD), bytes);
});

Deno.test("sealed segment store: nothing saved reads as nothing, and an empty file seals and opens", async () => {
  const { store } = await sealed();
  assertEquals(await store.read(VAULT, BOARD), null);
  await store.write(VAULT, BOARD, new Uint8Array(0));
  assertEquals(await store.read(VAULT, BOARD), new Uint8Array(0));
});

Deno.test("sealed segment store: listing, the head and removing pass through to the files", async () => {
  const { store, inner } = await sealed();
  await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3]));
  assertEquals(await store.list(VAULT), [BOARD]);
  assertEquals((await store.head(VAULT, BOARD, 4))?.length, 4);
  assertEquals(await store.head(VAULT, BOARD, 4), await inner.head(VAULT, BOARD, 4));
  await store.remove(VAULT, BOARD);
  assertEquals(await store.read(VAULT, BOARD), null);
});

Deno.test("sealed segment store: a file of another board or vault, another key or purpose is refused", async () => {
  const { store, inner } = await sealed(1);
  await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3]));
  const file = (await inner.read(VAULT, BOARD)) ?? new Uint8Array();
  // Moved to another board, or to another vault.
  await inner.write(VAULT, OTHER, file);
  await assertRejects(() => store.read(VAULT, OTHER), SealedFileError);
  await inner.write(OTHER, BOARD, file);
  await assertRejects(() => store.read(OTHER, BOARD), SealedFileError);
  // Another key, and the same key for another purpose.
  const other = new SealedSegmentStore(inner, await SealingKey.from(keyBytes(2), "caches"));
  await assertRejects(() => other.read(VAULT, BOARD), SealKeyError);
  for (const purpose of ["files", "sync"] as const) {
    const wrong = new SealedSegmentStore(inner, await SealingKey.from(keyBytes(1), purpose));
    await assertRejects(() => wrong.read(VAULT, BOARD), SealKeyError);
  }
});

Deno.test("sealed segment store: a file cut short, changed or not sealed is refused by name", async () => {
  const { store, inner } = await sealed();
  await store.write(VAULT, BOARD, new TextEncoder().encode("entries"));
  const file = (await inner.read(VAULT, BOARD)) ?? new Uint8Array();
  const refused: Record<string, Uint8Array> = {
    empty: new Uint8Array(0),
    plain: new TextEncoder().encode(
      "NTSG plain entries, not sealed at all, long enough to look so",
    ),
    headerOnly: file.slice(0, 36),
    cutShort: file.slice(0, file.length - 1),
    lengthened: new Uint8Array([...file, 7]),
    bodyFlipped: file.map((byte, index) => index === 38 ? byte ^ 0x80 : byte),
    tagFlipped: file.map((byte, index) => index === file.length - 1 ? byte ^ 1 : byte),
    nonceFlipped: file.map((byte, index) => index === 25 ? byte ^ 1 : byte),
    formatRaised: file.map((byte, index) => index === 4 ? 9 : byte),
  };
  for (const [name, bytes] of Object.entries(refused)) {
    await inner.write(VAULT, BOARD, bytes);
    const error = await store.read(VAULT, BOARD).then(() => null, (thrown: unknown) => thrown);
    assert(isSealedRefusal(error), name);
  }
});

Deno.test("sealed segment store: the path bound into a seal does not depend on the folder", () => {
  assertEquals(sealedPathOf(VAULT, BOARD), `search/${VAULT}/${BOARD}.segment`);
});

Deno.test("sealed segment store: only the sealing's own refusals are sealed refusals", () => {
  assertFalse(isSealedRefusal(new TypeError("no")));
  assertFalse(isSealedRefusal(null));
  assertFalse(isSealedRefusal("tampered"));
  assertFalse(isSealedRefusal(new Deno.errors.NotFound("gone")));
});
