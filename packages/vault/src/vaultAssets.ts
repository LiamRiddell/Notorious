/**
 * @module
 * The vault's asset registry on disk (ADR-0404 §3, ADR-0435): the `assets/` folder, laid out
 * like any document folder, made with the vault, plus `assets/labels/`, the sealed write-once
 * label files that hold each asset's name. The vault worker alone holds it.
 *
 * Every write is saved at once as one chunk of this device's, so a rename or a trash a person made
 * is on disk before it is answered. A registry chunk past `MAX_REGISTRY_CHUNK` is refused by name
 * before Loro reads it, whoever wrote it, so no device can flood the registry through one file.
 *
 * Nothing here walks the registry on a request a person waits for in the page: the finder and the
 * first count of the sizes walk it in slices, giving the worker back between them, so a board's
 * save never waits behind a walk for more than one slice.
 */
import { yieldToEventLoop } from "@notorious/common";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import {
  type AssetEntry,
  assetGroupOf,
  type AssetLabel,
  AssetLabelError,
  AssetRegistry,
  type AssetTotalsView,
  checkFile,
  cleanFileName,
  decodeLabel,
  encodeLabel,
  LABELS_FOLDER,
  type NewAsset,
} from "@notorious/model";
import type { AssetPage, AssetQuery, AssetView } from "@notorious/protocol/assets";
import { hasFile, StorageMissingError, type VaultStorage } from "@notorious/storage";
import { DocumentStore, type SkippedFile } from "./document.ts";
import type { CompactionQueue } from "./compaction.ts";
import { COMPACT_AFTER_CHUNKS } from "./compactionCoverage.ts";
import { CHUNK_HEADER_BYTES, VaultFileError } from "./files.ts";
import { ID_PATTERN, newId } from "./ids.ts";
import { type BlobNamer, getNamedBlob, PLAIN_BLOB_NAMER, putNamedBlob } from "./blobs.ts";

/**
 * The registry's folder.
 */
export const ASSETS_FOLDER = "assets";

/**
 * The largest registry chunk read or written: 4 MiB of payload (ADR-0404 §3).
 */
export const MAX_REGISTRY_CHUNK = 4 * 1024 * 1024;

/**
 * How many assets one slice of a walk reads before it gives the worker back.
 */
export const WALK_SLICE = 2_000;

/**
 * The most label files kept read.
 */
const LABEL_CACHE_SIZE = 2_000;

/**
 * A registry chunk's path: `assets/changes/<replica>/<number>.chg`.
 */
const REGISTRY_CHUNK = /^assets\/changes\/[^/]+\/\d+\.chg$/;

/**
 * The vault's storage as the registry reads it: a chunk of the registry past the limit is
 * refused as `too_large` before its bytes reach Loro, and listed as skipped like any damaged file.
 */
export function cappedRegistryStorage(storage: VaultStorage): VaultStorage {
  return {
    list: (folder) => storage.list(folder),
    create: (path, data) => storage.create(path, data),
    remove: (path) => storage.remove(path),
    read: async (path) => {
      const bytes = await storage.read(path);
      if (REGISTRY_CHUNK.test(path) && bytes.byteLength > CHUNK_HEADER_BYTES + MAX_REGISTRY_CHUNK) {
        throw new VaultFileError(
          "too_large",
          `a registry chunk holds at most ${MAX_REGISTRY_CHUNK} bytes`,
        );
      }
      return bytes;
    },
  };
}

/**
 * Gives the worker back for a moment, so a save queued behind a walk goes first.
 */
function yieldToWorker(): Promise<void> {
  return yieldToEventLoop();
}

/**
 * What a new asset is given by whoever stores it; the registry adds the id and the label.
 */
export type AssetRequest = Omit<NewAsset, "id" | "label"> & {
  readonly id?: string;
  readonly name: string;
  readonly source?: string;
};

/**
 * Who stores a file, where and when: the device's word for the writer, the project it was added
 * in, and the time.
 */
export interface StoreRequest {
  readonly name: string;
  readonly addedBy: string;
  readonly project: string | null;
  readonly added: number;
}

/**
 * A file read back: its bytes, checked against their keyed name, and its type re-sniffed from
 * them now, never the registry's; `picture` is true only for a type the page may draw.
 */
export interface ReadFile {
  readonly bytes: Uint8Array;
  readonly type: string;
  readonly picture: boolean;
}

/**
 * A file the strict checks refused, with the reason a person reads (#1665).
 */
export class FileRefused extends ArgumentError {
  readonly problem: string;

  constructor(problem: string, message: string) {
    super({ code: "vault.file-refused", message, context: { argument: "data" } });
    this.name = "FileRefused";
    this.problem = problem;
  }
}

/**
 * The picture types the page draws through `<img>`, by the core's own sniff (ADR-0404 §10).
 */
const DRAWN_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/avif",
  "image/svg+xml",
]);

/**
 * One vault's asset registry, opened with the vault.
 */
export class VaultAssets {
  readonly #storage: VaultStorage;
  readonly #store: DocumentStore;
  readonly #registry: AssetRegistry;
  readonly #labels = new Map<string, AssetLabel | null>();
  readonly #namer: BlobNamer;
  readonly #compaction: CompactionQueue | null;
  /**
   * How many saves since the registry was last queued for compaction.
   */
  #saves = 0;

  private constructor(
    storage: VaultStorage,
    store: DocumentStore,
    registry: AssetRegistry,
    namer: BlobNamer,
    compaction: CompactionQueue | null,
  ) {
    this.#compaction = compaction;
    this.#storage = storage;
    this.#store = store;
    this.#registry = registry;
    this.#namer = namer;
  }

  /**
   * Opens the registry, making its folder first in a vault that has none. Two devices that make
   * it at once write the same `doc.json` bytes, and each its own schema change, which merge.
   */
  static async open(
    storage: VaultStorage,
    replica: string,
    namer: BlobNamer = PLAIN_BLOB_NAMER,
    compaction: CompactionQueue | null = null,
  ): Promise<VaultAssets> {
    const capped = cappedRegistryStorage(storage);
    if (!(await hasFile(capped, `${ASSETS_FOLDER}/doc.json`))) {
      await DocumentStore.create(capped, ASSETS_FOLDER, "assets");
    }
    const store = await DocumentStore.open(capped, ASSETS_FOLDER, replica, MAX_REGISTRY_CHUNK);
    const registry = AssetRegistry.open(store.document);
    const assets = new VaultAssets(capped, store, registry, namer, compaction);
    if (store.dirty) await store.save();
    return assets;
  }

  /**
   * The registry, for the core's own reads in this worker.
   */
  get registry(): AssetRegistry {
    return this.#registry;
  }

  /**
   * Files skipped as damaged or too large when the registry was opened.
   */
  get skipped(): readonly SkippedFile[] {
    return this.#store.skipped;
  }

  /**
   * Adds an asset with its name in a new label file, the label first so the registry never
   * names a label that is not on disk. Answers the asset as it is read.
   */
  async add(request: AssetRequest): Promise<AssetView> {
    const label = await this.#writeLabel({
      name: request.name,
      ...(request.source === undefined ? {} : { source: request.source }),
    });
    const entry = this.#registry.add({
      id: request.id ?? newId(),
      kind: request.kind,
      type: request.type,
      blob: request.blob,
      bytes: request.bytes,
      label,
      addedBy: request.addedBy,
      added: request.added,
      project: request.project,
    });
    await this.#save();
    return await this.#view(entry);
  }

  /**
   * Stores a file of any type as an asset (#1665): the strict checks first, so a refused file
   * writes nothing; then its bytes once under their keyed name; then, unless a live asset already
   * names those bytes (a file dropped twice is one asset), a new asset with its name in a label
   * file. Its type is the one its bytes say. `onReplaced` hears where a damaged copy of the blob
   * was set aside (#1119).
   */
  async storeFile(
    given: Uint8Array,
    request: StoreRequest,
    onReplaced?: (aside: string) => void,
  ): Promise<AssetView> {
    // A copy is checked and written, so bytes changed by their sender between the check and the
    // write never reach the vault unchecked (#1685).
    const bytes = given.slice();
    const check = checkFile(bytes, request.name);
    if (!check.ok) throw new FileRefused(check.problem, check.message);
    const blob = await putNamedBlob(this.#storage, bytes, this.#namer, onReplaced);
    const live = this.#registry.assetsOfBlob(blob).map((id) => this.#registry.get(id))
      .find((entry) => entry !== null && !entry.trashed);
    if (live !== undefined && live !== null) return await this.#view(live);
    return await this.add({
      kind: "file",
      type: check.type,
      blob,
      bytes: bytes.length,
      addedBy: request.addedBy,
      added: request.added,
      project: request.project,
      name: cleanFileName(request.name),
    });
  }

  /**
   * A file asset's bytes, checked against their name, with its type sniffed again from them.
   * A trashed asset still reads; an asset whose blob has not arrived is refused saying so.
   */
  async readFile(id: string): Promise<ReadFile> {
    const entry = this.#required(id);
    if (entry.blob === null) {
      throw new ArgumentError({ message: "this asset is a document, not a file" });
    }
    let bytes: Uint8Array;
    try {
      bytes = await getNamedBlob(this.#storage, entry.blob, this.#namer);
    } catch (error) {
      // A file still on its way is said as such; any other failure goes on.
      if (!(error instanceof StorageMissingError)) throw error;
      throw new NotFoundError({
        message: "This file hasn't reached this vault yet; try again once it has synced",
        context: { what: "file" },
        cause: error,
      });
    }
    const check = checkFile(bytes);
    const type = check.ok ? check.type : "application/octet-stream";
    return { bytes, type, picture: DRAWN_TYPES.has(type) };
  }

  /**
   * Points every asset that names blob `from` at blob `to` (#2395), which holds the same bytes, and
   * saves before it answers, so the blob under the old name can be removed. Names nothing again
   * once done, so a conversion that was cut off tries it again safely.
   */
  async renameBlob(from: string, to: string): Promise<number> {
    let changed = 0;
    for (const id of this.#registry.assetsOfBlob(from)) {
      if (this.#registry.reblob(id, to)) changed += 1;
    }
    if (changed > 0) await this.#save();
    return changed;
  }

  /**
   * True when any asset names `blob`, in the trash or not: a blob goes only when a person erases
   * every asset that names it, never because one of two sharing it was trashed (ADR-0404 §6).
   */
  blobInUse(blob: string): boolean {
    return this.#registry.assetsOfBlob(blob).length > 0;
  }

  /**
   * The name of the blob an asset's file is kept in, or null when the registry names no such asset
   * or the asset is a document.
   */
  blobOf(id: string): string | null {
    return this.#registry.get(id)?.blob ?? null;
  }

  /**
   * One asset as it is read, or null when the registry names none.
   */
  async get(id: string): Promise<AssetView | null> {
    const entry = this.#registry.get(id);
    return entry === null ? null : await this.#view(entry);
  }

  /**
   * Renames an asset: a new label file, then the registry pointed at it.
   */
  async rename(id: string, name: string): Promise<AssetView> {
    const before = this.#required(id);
    const label = await this.#writeLabel({ name });
    const entry = this.#registry.relabel(before.id, label);
    await this.#save();
    return await this.#view(entry);
  }

  /**
   * Moves assets to the trash, or back, all of them or none: an id the registry does not name
   * is refused before anything is written.
   */
  async setTrashed(ids: readonly string[], trashed: boolean): Promise<AssetView[]> {
    const entries = ids.map((id) => this.#required(id));
    const changed = entries.map((entry) => this.#registry.setTrashed(entry.id, trashed));
    await this.#save();
    return await Promise.all(changed.map((entry) => this.#view(entry)));
  }

  /**
   * The vault's sizes by group. The first ask counts the registry in slices; later ones read
   * only what changed.
   */
  async totals(): Promise<AssetTotalsView> {
    if (!this.#registry.totalsReady) {
      // Each asset's entry is read once, in slices, so the count never holds the worker long.
      const ids = this.#registry.ids();
      for (let start = 0; start < ids.length; start += WALK_SLICE) {
        for (const id of ids.slice(start, start + WALK_SLICE)) this.#registry.get(id);
        await yieldToWorker();
      }
    }
    return this.#registry.totals();
  }

  /**
   * One page of the storage view's finder: assets of a group, live or trashed, added before a
   * time the person chose, oldest or largest first. Walks the registry in slices.
   */
  async find(query: AssetQuery): Promise<AssetPage> {
    const matches: AssetEntry[] = [];
    const ids = this.#registry.ids();
    for (let start = 0; start < ids.length; start += WALK_SLICE) {
      for (const id of ids.slice(start, start + WALK_SLICE)) {
        const entry = this.#registry.get(id);
        if (entry !== null && matchesQuery(entry, query)) matches.push(entry);
      }
      await yieldToWorker();
    }
    const ordered = query.sort === "largest"
      ? matches.sort((left, right) => right.bytes - left.bytes || compareIds(left.id, right.id))
      : matches;
    const from = query.after === null
      ? 0
      : ordered.findIndex((entry) => entry.id === query.after) + 1;
    const page = ordered.slice(from, from + query.limit);
    const next = from + query.limit < ordered.length ? (page.at(-1)?.id ?? null) : null;
    return { assets: await Promise.all(page.map((entry) => this.#view(entry))), next };
  }

  /**
   * Repairs a document asset's cached type and size from its document, which decides (ADR-0404
   * §2): run when the document opens, so a crash between the document's step and the registry's
   * leaves nothing wrong for long. Answers whether anything changed.
   */
  async repairDocument(id: string, type: string, bytes: number): Promise<boolean> {
    if (!this.#registry.repairDocument(id, type, bytes)) return false;
    await this.#save();
    return true;
  }

  /**
   * Takes in what other devices wrote since the registry was opened.
   */
  async refresh(): Promise<number> {
    // A compaction under way removes files, so the registry is never read while one runs.
    await this.#compaction?.settled();
    return await this.#store.refresh();
  }

  /**
   * Saves the registry's changes, and queues a compaction once enough chunks have been written
   * since the last one (#2058): the registry compacts on its own chunk count during the session.
   */
  async #save(): Promise<void> {
    await this.#store.save();
    this.#saves += 1;
    if (this.#compaction === null || this.#saves < COMPACT_AFTER_CHUNKS) return;
    this.#saves = 0;
    this.#compaction.queueFiles(this.#storage, ASSETS_FOLDER, this.#store.replica);
  }

  /**
   * Saves anything not yet saved.
   */
  async flush(): Promise<void> {
    if (this.#store.dirty) await this.#store.save();
  }

  /**
   * The asset or a `missing` refusal.
   */
  #required(id: string): AssetEntry {
    const entry = this.#registry.get(id);
    if (entry === null) {
      throw new NotFoundError({ message: "no such asset", context: { what: "asset" } });
    }
    return entry;
  }

  /**
   * Writes a new label file and answers its id.
   */
  async #writeLabel(label: AssetLabel): Promise<string> {
    const id = newId();
    await this.#storage.create(`${LABELS_FOLDER}/${id}`, encodeLabel(label));
    this.#remember(id, decodeLabel(encodeLabel(label)));
    return id;
  }

  /**
   * A label by its id, from the cache or its file; null when its file is not here yet (still
   * syncing) or cannot be read, which shows as "Untitled file".
   */
  async #label(id: string | null): Promise<AssetLabel | null> {
    if (id === null || !ID_PATTERN.test(id)) return null;
    if (this.#labels.has(id)) return this.#labels.get(id) ?? null;
    let label: AssetLabel | null = null;
    try {
      label = decodeLabel(await this.#storage.read(`${LABELS_FOLDER}/${id}`));
    } catch (error) {
      // A label still on its way is read again next time, unremembered; a broken one is
      // remembered as broken. Anything else is a fault and goes on.
      if (error instanceof StorageMissingError) return null;
      if (!(error instanceof AssetLabelError)) throw error;
    }
    this.#remember(id, label);
    return label;
  }

  /**
   * Keeps a label read, letting the oldest go past the cache's size.
   */
  #remember(id: string, label: AssetLabel | null): void {
    if (this.#labels.size >= LABEL_CACHE_SIZE) {
      const oldest = this.#labels.keys().next();
      if (oldest.done !== true) this.#labels.delete(oldest.value);
    }
    this.#labels.set(id, label);
  }

  /**
   * An entry as it is read, with its name.
   */
  async #view(entry: AssetEntry): Promise<AssetView> {
    const label = await this.#label(entry.label);
    return {
      id: entry.id,
      kind: entry.kind,
      type: entry.type,
      group: assetGroupOf(entry),
      bytes: entry.bytes,
      name: label?.name ?? "Untitled file",
      addedBy: entry.addedBy,
      added: entry.added,
      project: entry.project,
      trashed: entry.trashed,
    };
  }
}

/**
 * Orders two ids by their code units.
 */
function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * True when an entry is one the finder asks for.
 */
function matchesQuery(entry: AssetEntry, query: AssetQuery): boolean {
  if (entry.trashed !== query.trashed) return false;
  if (query.group !== null && assetGroupOf(entry) !== query.group) return false;
  return query.addedBefore === null || entry.added < query.addedBefore;
}
