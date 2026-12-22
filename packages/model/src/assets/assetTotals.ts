/**
 * @module
 * The registry's sizes by group (ADR-0435): what the storage view shows at the vault's level,
 * how many assets of each group the vault holds and how many bytes they take, kept up to date as
 * the registry changes so a read never walks it. The first read counts the registry once; after
 * that each change to an asset's root map recounts that asset alone.
 *
 * Groups are few and fixed, so a registry flooded with made-up types still answers a handful of
 * rows. Trashed assets are counted apart, as what emptying the trash would free, and the bytes on
 * disk count each blob once, since two assets may share one (ADR-0404 §6).
 */
import type { AssetEntry } from "./assetRegistry.ts";

/**
 * The groups the storage view sums by.
 */
export const ASSET_GROUPS = [
  "image",
  "video",
  "audio",
  "pdf",
  "text",
  "data",
  "archive",
  "document",
  "other",
] as const;

/**
 * One group's name.
 */
export type AssetGroup = (typeof ASSET_GROUPS)[number];

/**
 * How many assets and bytes one group holds.
 */
export interface GroupTotal {
  readonly count: number;
  readonly bytes: number;
}

/**
 * The registry's sizes at the vault's level.
 */
export interface AssetTotalsView {
  /**
   * Live (untrashed) assets, by group, every group present.
   */
  readonly groups: Readonly<Record<AssetGroup, GroupTotal>>;
  /**
   * Every live asset.
   */
  readonly live: GroupTotal;
  /**
   * Trashed assets: what emptying the trash could free.
   */
  readonly trashed: GroupTotal;
  /**
   * The bytes the vault's blobs take, each blob counted once.
   */
  readonly stored: number;
}

/**
 * The groups a MIME type's top level or its subtype names, read from a map so no other name is
 * taken for one.
 */
const MEDIA_GROUPS: ReadonlyMap<string, AssetGroup> = new Map([
  ["image/", "image"],
  ["video/", "video"],
  ["audio/", "audio"],
  ["/pdf", "pdf"],
  ["/json", "data"],
  ["/csv", "data"],
  ["/zip", "archive"],
  ["text/", "text"],
]);

/**
 * The group a MIME type or a document belongs to: by its top level for media, then by its
 * subtype, then text, then other.
 */
export function assetGroupOf(entry: Pick<AssetEntry, "kind" | "type">): AssetGroup {
  if (entry.kind === "document") return "document";
  const [top = "", sub = ""] = entry.type.split("/");
  const media = MEDIA_GROUPS.get(`${top}/`);
  if (media !== undefined && top !== "text") return media;
  return MEDIA_GROUPS.get(`/${sub}`) ?? media ?? "other";
}

/**
 * A count of nothing in every group.
 */
function emptyGroups(): Record<AssetGroup, { count: number; bytes: number }> {
  const zero = () => ({ count: 0, bytes: 0 });
  return {
    image: zero(),
    video: zero(),
    audio: zero(),
    pdf: zero(),
    text: zero(),
    data: zero(),
    archive: zero(),
    document: zero(),
    other: zero(),
  };
}

/**
 * One asset's share of the totals.
 */
interface Share {
  readonly group: AssetGroup;
  readonly bytes: number;
  readonly trashed: boolean;
  readonly blob: string | null;
}

/**
 * The running totals over a registry, recounted asset by asset as changes arrive.
 */
export class AssetTotals {
  readonly #read: (id: string) => AssetEntry | null;
  readonly #shares = new Map<string, Share>();
  /**
   * How many assets name each blob, and its size.
   */
  readonly #blobs = new Map<string, { refs: number; bytes: number; ids: Set<string> }>();
  /**
   * Assets changed since the last read, recounted when the totals are next read.
   */
  readonly #pending = new Set<string>();
  #ready = false;

  constructor(read: (id: string) => AssetEntry | null) {
    this.#read = read;
  }

  /**
   * True once the registry has been counted.
   */
  get ready(): boolean {
    return this.#ready;
  }

  /**
   * Notes that a root of the registry changed: an asset's root map, or the id map.
   */
  touched(root: unknown): void {
    if (!this.#ready || typeof root !== "string") return;
    if (root.startsWith("asset:")) this.#pending.add(root.slice("asset:".length));
    else if (root === "assetIds") this.#ready = false;
  }

  /**
   * Counts every asset in `ids` afresh.
   */
  rebuild(ids: readonly string[]): void {
    this.#shares.clear();
    this.#blobs.clear();
    this.#pending.clear();
    for (const id of ids) this.#recount(id);
    this.#ready = true;
  }

  /**
   * The totals as they stand, after recounting what changed.
   */
  read(): AssetTotalsView {
    for (const id of this.#pending) this.#recount(id);
    this.#pending.clear();
    const groups = emptyGroups();
    const live = { count: 0, bytes: 0 };
    const trashed = { count: 0, bytes: 0 };
    for (const share of this.#shares.values()) {
      const into = share.trashed ? trashed : live;
      into.count++;
      into.bytes += share.bytes;
      if (share.trashed) continue;
      groups[share.group].count++;
      groups[share.group].bytes += share.bytes;
    }
    let stored = 0;
    for (const blob of this.#blobs.values()) stored += blob.bytes;
    return { groups, live, trashed, stored };
  }

  /**
   * Takes one asset's old share out and puts its current one in.
   */
  #recount(id: string): void {
    const before = this.#shares.get(id);
    if (before !== undefined) {
      this.#shares.delete(id);
      this.#release(before.blob, id);
    }
    const entry = this.#read(id);
    if (entry === null) return;
    const share = {
      group: assetGroupOf(entry),
      bytes: entry.bytes,
      trashed: entry.trashed,
      blob: entry.blob,
    };
    this.#shares.set(id, share);
    if (share.blob === null) return;
    const held = this.#blobs.get(share.blob);
    if (held === undefined) {
      this.#blobs.set(share.blob, { refs: 1, bytes: share.bytes, ids: new Set([id]) });
    } else {
      held.refs++;
      held.ids.add(id);
    }
  }

  /**
   * The assets that name `blob`, after recounting what changed; empty for a blob none names.
   */
  assetsOfBlob(blob: string): string[] {
    for (const id of this.#pending) this.#recount(id);
    this.#pending.clear();
    return [...(this.#blobs.get(blob)?.ids ?? [])].sort();
  }

  /**
   * Lets go of one asset's hold on a blob.
   */
  #release(blob: string | null, id: string): void {
    if (blob === null) return;
    const held = this.#blobs.get(blob);
    if (held === undefined) return;
    held.refs--;
    held.ids.delete(id);
    if (held.refs <= 0) this.#blobs.delete(blob);
  }
}
