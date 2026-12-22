/**
 * @module
 * The vault's asset registry (ADR-0404 §3, ADR-0435): one Loro document at the vault's `assets/`
 * folder listing every file and content document a block can point at. Each asset is a root map
 * of its own, `asset:<id>`, with flat keys, and a root map `assetIds` names every asset, so two
 * devices that rename and trash one asset at once keep both changes (one key each).
 *
 * ```mermaid
 * flowchart LR
 *   IDS["assetIds<br/>id to true"] --> ENTRY["asset:&lt;id&gt;<br/>kind, type, blob, bytes,<br/>label, addedBy, added,<br/>project, trashed"]
 *   ENTRY -->|"label"| LABEL["assets/labels/&lt;id&gt;<br/>sealed, write-once name"]
 *   ENTRY -->|"blob"| BLOB["blobs/&lt;hash&gt;"]
 * ```
 *
 * The registry is bounded. Writes are strict: every value is checked and capped, and a registry
 * holds at most `MAX_ASSETS` entries. Reads are lenient and cheap: an entry is read by its named
 * keys with `get`, never as a whole map, so a forged entry of 200,000 keys costs a read no more
 * than an honest one, and a value that is not in its form reads as absent. A name never enters
 * the registry: `label` is the id of a sealed label file, and a rename writes a new one, so no
 * snapshot or history of the registry holds a name's bytes. Which blocks point at an asset is not
 * stored here either; it is derived on each device (`assetReferences.ts`).
 *
 * The keys `thread`, `derivedFrom` and `link` are reserved for later releases and never written.
 */
import { ArgumentError } from "@notorious/validation/errors";
import type { LoroMap } from "loro-crdt";
import { CONTENT_NAME_PATTERN } from "@notorious/plugins";
import { TREE_ENTRY_PATTERN, withoutHiddenCharacters } from "@notorious/protocol";
import { CrdtDocument, loroOf } from "../crdt.ts";
import { AssetTotals } from "./assetTotals.ts";

/**
 * The registry's own schema, kept in `meta.schema`. A registry of a newer schema is refused by
 * name before anything reads or writes it.
 */
export const ASSET_REGISTRY_SCHEMA = 1;

/**
 * The most entries one registry holds; an add past it is refused by name.
 */
export const MAX_ASSETS = 200_000;

/**
 * The longest `addedBy`, the device's word for who added an asset.
 */
export const MAX_ADDED_BY = 120;

/**
 * The largest file an entry may record: 1 TiB, far past any file a vault stores.
 */
export const MAX_ASSET_BYTES = 2 ** 40;

/**
 * An asset id: a 26-character vault id. A document asset's id is its folder's, `docs/<id>/`.
 */
export const ASSET_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The registry id a block's asset name points at, or null for a legacy blob name or text that is
 * no name. A picture or a row's file is named `<id>.<extension>` (ADR-0486); the extension is
 * dropped here, so a name never reaches the registry with its hint. The caller checks the whole
 * name against its pattern first (`IMAGE_ASSET_PATTERN`, `ROW_FILE_ASSET_PATTERN`); this reads
 * only the id.
 */
export function registryIdOf(asset: string): string | null {
  if (asset.length < 28 || asset.length > 40 || asset[26] !== ".") return null;
  const id = asset.slice(0, 26);
  return ASSET_ID_PATTERN.test(id) ? id : null;
}

/**
 * A blob's name in `blobs/`: 64 lowercase hex digits, the SHA-256 of its bytes in a plain vault
 * and their keyed hash in an encrypted one (ADR-0404 §3).
 */
export const BLOB_HASH_PATTERN = /^[0-9a-f]{64}$/;

/**
 * A file's sniffed type, a MIME type in lowercase, at most 72 characters.
 */
export const FILE_TYPE_PATTERN = /^[a-z]{1,12}\/[a-z0-9][a-z0-9.+-]{0,58}$/;

/**
 * What an asset is: a file (bytes in a blob) or a content document of its own.
 */
export const ASSET_KINDS = ["file", "document"] as const;

/**
 * An asset's kind.
 */
export type AssetKind = (typeof ASSET_KINDS)[number];

/**
 * One asset as the registry holds it, every field read by name.
 */
export interface AssetEntry {
  readonly id: string;
  readonly kind: AssetKind;
  /**
   * A file's MIME type sniffed from its bytes, or a document's content type (a cache of its
   * `doc.json`, which decides).
   */
  readonly type: string;
  /**
   * The blob holding a file's current bytes; null for a document.
   */
  readonly blob: string | null;
  readonly bytes: number;
  /**
   * The id of the sealed label file holding the asset's name, or null when it has none.
   */
  readonly label: string | null;
  /**
   * Who added it, as the collaboration server named the writer: the device's word.
   */
  readonly addedBy: string;
  /**
   * When it was added, in milliseconds: shown to a person and offered to sort by, never used to
   * decide anything on its own (ADR-0404 §5).
   */
  readonly added: number;
  /**
   * The project (a tree entry) the asset was added in, or null. Set when it is added and never
   * written by an agent.
   */
  readonly project: string | null;
  readonly trashed: boolean;
}

/**
 * What a new asset is given. The registry checks every field before it writes anything.
 */
export interface NewAsset {
  readonly id: string;
  readonly kind: AssetKind;
  readonly type: string;
  readonly blob: string | null;
  readonly bytes: number;
  readonly label: string | null;
  readonly addedBy: string;
  readonly added: number;
  readonly project: string | null;
}

/**
 * Why the registry refused a read or a write.
 */
export type AssetRegistryProblem =
  | "newer_schema"
  | "bad_asset"
  | "full"
  | "exists"
  | "missing";

/**
 * A registry this build cannot read, or a write it refuses, with the reason.
 */
export class AssetRegistryError extends ArgumentError {
  readonly problem: AssetRegistryProblem;

  constructor(
    problem: AssetRegistryProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({ code: "asset.registry-refused", message, context: { problem }, cause: options.cause });
    this.name = "AssetRegistryError";
    this.problem = problem;
  }
}

/**
 * How many entries the registry keeps read, so a value that is costly to copy out of the
 * document (a forged 5 MB string) is copied once, not on every read.
 */
export const ENTRY_CACHE_SIZE = 10_000;

/**
 * The root map naming every asset.
 */
const ASSET_IDS = "assetIds";

/**
 * The root map holding one asset's fields.
 */
export function assetMap(id: string): string {
  return `asset:${id}`;
}

/**
 * A field read as text matching `pattern`, or null.
 */
function textField(map: LoroMap, key: string, pattern: RegExp): string | null {
  const value: unknown = map.get(key);
  return typeof value === "string" && value.length <= 128 && pattern.test(value) ? value : null;
}

/**
 * A field read as a whole number from 0 to `limit`, or null.
 */
function countField(map: LoroMap, key: string, limit: number): number | null {
  const value: unknown = map.get(key);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= limit
    ? value
    : null;
}

/**
 * True when `type` is a type an asset of `kind` may have.
 */
function typeFits(kind: AssetKind, type: string): boolean {
  return kind === "file" ? FILE_TYPE_PATTERN.test(type) : CONTENT_NAME_PATTERN.test(type);
}

/**
 * Reads one asset's fields by name, or null when the entry is not in its form: an unknown kind,
 * a type that does not fit it, or a file with no blob.
 */
export function readAssetEntry(map: LoroMap, id: string): AssetEntry | null {
  const kindValue: unknown = map.get("kind");
  const kind = ASSET_KINDS.find((each) => each === kindValue);
  const typeValue: unknown = map.get("type");
  if (kind === undefined || typeof typeValue !== "string" || !typeFits(kind, typeValue)) {
    return null;
  }
  const blob = textField(map, "blob", BLOB_HASH_PATTERN);
  if ((kind === "file") !== (blob !== null)) return null;
  const addedBy: unknown = map.get("addedBy");
  return {
    id,
    kind,
    type: typeValue,
    blob,
    bytes: countField(map, "bytes", MAX_ASSET_BYTES) ?? 0,
    label: textField(map, "label", ASSET_ID_PATTERN),
    addedBy: typeof addedBy === "string" ? withoutHiddenCharacters(addedBy, MAX_ADDED_BY) : "",
    added: countField(map, "added", Number.MAX_SAFE_INTEGER) ?? 0,
    project: textField(map, "project", TREE_ENTRY_PATTERN),
    trashed: map.get("trashed") === true,
  };
}

/**
 * Refuses a new asset that is not in its form, naming the field at fault.
 */
function checkNewAsset(asset: NewAsset): void {
  const bad = (field: string, rule: string) =>
    new AssetRegistryError("bad_asset", `${field}: ${rule}`);
  // What the asset is: its id, kind and type, and a blob for a file only.
  if (typeof asset.id !== "string" || !ASSET_ID_PATTERN.test(asset.id)) {
    throw bad("id", "must be a vault id");
  }
  if (!ASSET_KINDS.includes(asset.kind)) throw bad("kind", "must be file or document");
  if (typeof asset.type !== "string" || !typeFits(asset.kind, asset.type)) {
    throw bad("type", "must be a MIME type for a file or a content type for a document");
  }
  const blobFits = asset.kind === "file"
    ? typeof asset.blob === "string" && BLOB_HASH_PATTERN.test(asset.blob)
    : asset.blob === null;
  if (!blobFits) throw bad("blob", "a file names its blob and a document names none");
  // Its size, label, author, time and project, each in its form.
  if (!Number.isSafeInteger(asset.bytes) || asset.bytes < 0 || asset.bytes > MAX_ASSET_BYTES) {
    throw bad("bytes", "must be a size in bytes");
  }
  if (asset.label !== null && !ASSET_ID_PATTERN.test(asset.label)) {
    throw bad("label", "must be a label file's id");
  }
  if (typeof asset.addedBy !== "string" || asset.addedBy.length > MAX_ADDED_BY * 4) {
    throw bad("addedBy", `must be at most ${MAX_ADDED_BY} characters`);
  }
  if (!Number.isSafeInteger(asset.added) || asset.added < 0) throw bad("added", "must be a time");
  if (asset.project !== null && !TREE_ENTRY_PATTERN.test(asset.project)) {
    throw bad("project", "must be a project's tree id");
  }
}

/**
 * The asset registry open over its document. Every write is one commit with a message, so the
 * vault worker saves it as any other change.
 */
export class AssetRegistry {
  readonly #document: CrdtDocument;
  readonly #totals: AssetTotals;
  /**
   * Entries read since their root last changed, oldest first.
   */
  readonly #cache = new Map<string, AssetEntry | null>();

  private constructor(document: CrdtDocument) {
    this.#document = document;
    this.#totals = new AssetTotals((id) => this.get(id));
    loroOf(document).subscribe((batch) => {
      for (const event of batch.events) this.#touched(event.path[0]);
    });
  }

  /**
   * Forgets what was read of a root that changed, here or by an import.
   */
  #touched(root: unknown): void {
    if (typeof root === "string" && root.startsWith("asset:")) {
      this.#cache.delete(root.slice("asset:".length));
    }
    this.#totals.touched(root);
  }

  /**
   * Opens the registry in `document`, writing its schema into an empty one. A registry of a
   * newer schema, or one whose schema is not a number, is refused by name.
   */
  static open(document: CrdtDocument): AssetRegistry {
    const meta = loroOf(document).getMap("meta");
    const schema: unknown = meta.get("schema");
    if (schema === undefined) {
      meta.set("schema", ASSET_REGISTRY_SCHEMA);
      document.commit("assets.created");
    } else if (typeof schema !== "number" || !Number.isSafeInteger(schema) || schema < 1) {
      throw new AssetRegistryError("newer_schema", "the asset registry's schema is not readable");
    } else if (schema > ASSET_REGISTRY_SCHEMA) {
      throw new AssetRegistryError(
        "newer_schema",
        `the asset registry uses schema ${schema}, made by a newer Notorious; this version reads up to ${ASSET_REGISTRY_SCHEMA}`,
      );
    }
    return new AssetRegistry(document);
  }

  /**
   * One asset by its id, read by named keys, or null when the registry holds none in its form.
   */
  get(id: string): AssetEntry | null {
    if (typeof id !== "string" || !ASSET_ID_PATTERN.test(id)) return null;
    if (loroOf(this.#document).getMap(ASSET_IDS).get(id) !== true) return null;
    if (this.#cache.has(id)) return this.#cache.get(id) ?? null;
    const entry = readAssetEntry(loroOf(this.#document).getMap(assetMap(id)), id);
    if (this.#cache.size >= ENTRY_CACHE_SIZE) {
      const oldest = this.#cache.keys().next();
      if (oldest.done !== true) this.#cache.delete(oldest.value);
    }
    this.#cache.set(id, entry);
    return entry;
  }

  /**
   * True when the registry names `id`.
   */
  has(id: string): boolean {
    return ASSET_ID_PATTERN.test(id) &&
      loroOf(this.#document).getMap(ASSET_IDS).get(id) === true;
  }

  /**
   * How many assets the registry names.
   */
  get size(): number {
    return loroOf(this.#document).getMap(ASSET_IDS).size;
  }

  /**
   * Every asset id the registry names, in id order (which is the order they were made in). This
   * walks the whole id map, so it runs in the vault worker's background lane, never on a read a
   * person waits for.
   */
  ids(): string[] {
    return loroOf(this.#document).getMap(ASSET_IDS).keys()
      .filter((id) => ASSET_ID_PATTERN.test(id)).sort();
  }

  /**
   * Adds an asset, all of its fields or none. An id already named, a registry already at
   * `MAX_ASSETS` or a field not in its form is refused by name and nothing is written.
   */
  add(asset: NewAsset): AssetEntry {
    checkNewAsset(asset);
    const ids = loroOf(this.#document).getMap(ASSET_IDS);
    if (ids.get(asset.id) !== undefined) {
      throw new AssetRegistryError("exists", "the registry already names this asset");
    }
    if (ids.size >= MAX_ASSETS) {
      throw new AssetRegistryError("full", `a vault holds at most ${MAX_ASSETS} assets`);
    }
    const map = loroOf(this.#document).getMap(assetMap(asset.id));
    map.set("kind", asset.kind);
    map.set("type", asset.type);
    if (asset.blob !== null) map.set("blob", asset.blob);
    map.set("bytes", asset.bytes);
    if (asset.label !== null) map.set("label", asset.label);
    map.set("addedBy", withoutHiddenCharacters(asset.addedBy, MAX_ADDED_BY));
    map.set("added", asset.added);
    if (asset.project !== null) map.set("project", asset.project);
    ids.set(asset.id, true);
    this.#document.commit("assets.added");
    return this.#entry(asset.id);
  }

  /**
   * Points the asset at a new label file: a rename. The old label file is left for erase; the
   * registry never held its name.
   */
  relabel(id: string, label: string): AssetEntry {
    if (typeof label !== "string" || !ASSET_ID_PATTERN.test(label)) {
      throw new AssetRegistryError("bad_asset", "label: must be a label file's id");
    }
    this.#entry(id);
    loroOf(this.#document).getMap(assetMap(id)).set("label", label);
    this.#document.commit("assets.renamed");
    return this.#entry(id);
  }

  /**
   * Points the asset at the same bytes under another blob name (#2395): when a vault is encrypted
   * in place its plain-named blobs are copied under their keyed names, and each asset that named
   * one names the copy. Answers false, writing nothing, when it names that blob already.
   */
  reblob(id: string, blob: string): boolean {
    const before = this.#entry(id);
    if (before.blob === null) {
      throw new AssetRegistryError("bad_asset", "blob: a document has no blob to rename");
    }
    if (typeof blob !== "string" || !BLOB_HASH_PATTERN.test(blob)) {
      throw new AssetRegistryError("bad_asset", "blob: must be a blob's name");
    }
    if (before.blob === blob) return false;
    loroOf(this.#document).getMap(assetMap(id)).set("blob", blob);
    this.#document.commit("assets.blob-renamed");
    return true;
  }

  /**
   * Moves an asset to the trash or back. Its blob stays: a blob goes only when a person erases
   * it and no live asset names it (ADR-0404 §6).
   */
  setTrashed(id: string, trashed: boolean): AssetEntry {
    const before = this.#entry(id);
    if (before.trashed === trashed) return before;
    loroOf(this.#document).getMap(assetMap(id)).set("trashed", trashed);
    this.#document.commit(trashed ? "assets.trashed" : "assets.restored");
    return this.#entry(id);
  }

  /**
   * Repairs the fields of a document asset that cache its `doc.json` (ADR-0404 §2, V4): the
   * document decides, so a crash between the document's step and the registry's leaves a cache
   * the next open puts right. Answers whether anything changed.
   */
  repairDocument(id: string, type: string, bytes: number): boolean {
    const entry = this.get(id);
    if (entry === null || entry.kind !== "document" || !CONTENT_NAME_PATTERN.test(type)) {
      return false;
    }
    const safeBytes = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : entry.bytes;
    if (entry.type === type && entry.bytes === safeBytes) return false;
    const map = loroOf(this.#document).getMap(assetMap(id));
    map.set("type", type);
    map.set("bytes", safeBytes);
    this.#document.commit("assets.repaired");
    return true;
  }

  /**
   * The registry's sizes by group, kept up to date as changes arrive. The first call walks the
   * registry once; every later call reads only the assets changed since.
   */
  totals(): ReturnType<AssetTotals["read"]> {
    if (!this.#totals.ready) this.#totals.rebuild(this.ids());
    return this.#totals.read();
  }

  /**
   * The assets that name `blob`, from the running totals (the first ask counts the registry): how
   * a file stored twice finds the asset it already is, and how erase knows a blob is still named.
   */
  assetsOfBlob(blob: string): string[] {
    if (!this.#totals.ready) this.#totals.rebuild(this.ids());
    return this.#totals.assetsOfBlob(blob);
  }

  /**
   * True once the totals have been counted, so a read of them costs no walk.
   */
  get totalsReady(): boolean {
    return this.#totals.ready;
  }

  /**
   * An asset that must be there, or a `missing` refusal worded so it never says more.
   */
  #entry(id: string): AssetEntry {
    const entry = this.get(id);
    if (entry === null) throw new AssetRegistryError("missing", "no such asset");
    return entry;
  }
}
