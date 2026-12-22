/**
 * @module
 * What the sync worker's tests share: vaults laid out as the vault writes them, on in-memory
 * storage, a storage that fails where a test says, and the parts of a pass.
 */
import type { OpenStorage, StorageEntry, StorageReach, VaultStorage } from "@notorious/storage";
import { MemoryStorage } from "@notorious/storage/memory";
import { SyncKey, SyncRecord, type SyncSides, type SyncWarden, walkFiles } from "../module.ts";

/**
 * A board's folder, by the id the vault gives it.
 */
export const BOARD = "docs/01JB8Q00000000000000000DOC";

/**
 * This test device's replica id.
 */
export const REPLICA_A = "01JB8Q00000000000000000AAA";

/**
 * Another device's replica id.
 */
export const REPLICA_B = "01JB8Q00000000000000000BBB";

const ENCODER = new TextEncoder();

/**
 * Bytes of `text`.
 */
export function utf8(text: string): Uint8Array {
  return ENCODER.encode(text);
}

/**
 * Key bytes counting up from `start`: the same in every test, and different for each start.
 */
export function keyBytes(start = 1): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) => (start + i) % 256);
}

/**
 * The path of chunk `number` of `replica` on the test board.
 */
export function chunk(replica: string, number: number): string {
  return `${BOARD}/changes/${replica}/${String(number).padStart(6, "0")}.chg`;
}

/**
 * Lays out a small vault as the vault writes one: its manifest, the tree, a board with its
 * manifest, a chunk, a snapshot and a blob.
 */
export async function makeVault(
  storage: OpenStorage,
  vaultId = "01JB8Q00000000000000000VAU",
): Promise<void> {
  await storage.create("notorious.json", utf8(JSON.stringify({ id: vaultId, format: 1 })));
  await storage.create("tree/doc.json", utf8('{"type":"tree","format":1}'));
  await storage.create(`tree/changes/${REPLICA_A}/000001.chg`, utf8("tree chunk"));
  await storage.create(`${BOARD}/doc.json`, utf8('{"type":"board","format":1}'));
  await storage.create(chunk(REPLICA_A, 1), utf8("board chunk 1"));
  await storage.create(`${BOARD}/snapshots/aaaa.snap`, utf8("snapshot a"));
  await storage.create("blobs/abcd.png", utf8("png bytes"));
}

/**
 * Every file of a storage and its bytes, for two sides to be compared.
 */
export async function contents(storage: OpenStorage): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const decoder = new TextDecoder();
  for (const path of [...await walkFiles(storage)].sort()) {
    files.set(path, decoder.decode(await storage.read(path)));
  }
  return files;
}

/**
 * A warden for the pass's own tests, whose files are not real vault files: it vouches for every
 * path it is asked about, as the vault worker does when the newer file verifies, holds `held`,
 * and keeps every question it was asked. The vault worker's own checks are tested in
 * `apps/desktop/tests/syncTrust.test.ts` with real chunks.
 */
export class TestWarden implements SyncWarden {
  readonly asked: string[][] = [];
  held_: Set<string>;
  vouches: (path: string) => boolean;

  constructor(held: Iterable<string> = [], vouches: (path: string) => boolean = () => true) {
    this.held_ = new Set(held);
    this.vouches = vouches;
  }

  superseded(paths: readonly string[]): Promise<ReadonlySet<string>> {
    this.asked.push([...paths]);
    return Promise.resolve(new Set(paths.filter((path) => this.vouches(path))));
  }

  held(): Promise<ReadonlySet<string>> {
    return Promise.resolve(this.held_);
  }
}

/**
 * The parts of a pass between `local` and `remote`, with a record kept in `records`, and a warden
 * that vouches for every removal the folders suggest unless the test gives its own.
 */
export async function sidesOf(
  local: OpenStorage,
  remote: VaultStorage,
  records: OpenStorage = new MemoryStorage(),
  key = 1,
  warden: SyncWarden = new TestWarden(),
): Promise<SyncSides> {
  const syncKey = await SyncKey.from(keyBytes(key));
  const record = await SyncRecord.load(records, syncKey.checkHex);
  return { local, remote, key: syncKey, record, warden };
}

/**
 * What a failing storage does before an operation: nothing, or throw.
 */
export type Interceptor = (operation: "list" | "read" | "create" | "remove", path: string) =>
  | void
  | Promise<void>;

/**
 * A storage that passes every operation to `inner`, after `intercept` has had its say: where a
 * test drops a connection, removes a file mid-pass or moves a vault.
 */
export class InterceptedStorage implements OpenStorage {
  readonly inner: OpenStorage;
  intercept: Interceptor;

  constructor(inner: OpenStorage, intercept: Interceptor = () => {}) {
    this.inner = inner;
    this.intercept = intercept;
  }

  async list(folder: string): Promise<readonly StorageEntry[]> {
    await this.intercept("list", folder);
    return await this.inner.list(folder);
  }

  async read(path: string): Promise<Uint8Array> {
    await this.intercept("read", path);
    return await this.inner.read(path);
  }

  async create(path: string, data: Uint8Array): Promise<void> {
    await this.intercept("create", path);
    await this.inner.create(path, data);
  }

  async remove(path: string): Promise<boolean> {
    await this.intercept("remove", path);
    return await this.inner.remove(path);
  }

  assertInPlace(): Promise<void> {
    return this.inner.assertInPlace();
  }

  reach(): Promise<StorageReach> {
    return this.inner.reach();
  }
}
