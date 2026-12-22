/**
 * @module
 * Search over content documents and text files (ADR-0414 §8, #1675): each asset's entries, one a
 * row, kept in a file of the asset's own and held in an index of its own only while queries use
 * it. A query reads only the assets a block in its boards points at; an asset no query has used
 * for `CONTENT_IDLE_MS` is let go once it is saved, so the worker holds no resident copy of any
 * dataset beside the board index. Updates come from the content actor's change stream as plain
 * entries; which assets need reading again is answered from each vault's versions file.
 *
 * ```mermaid
 * flowchart LR
 *   STREAM["search.content<br/>entries set and removed"] --> HELD["The asset's index,<br/>while it is used"]
 *   FILES[("asset.content files<br/>and vault.versions")] -->|"loaded on query"| HELD
 *   HELD -->|"after a pause"| FILES
 *   QUERY["A query, its assets<br/>from the pointer table"] --> HELD
 *   HELD --> HITS["Matches by asset and entry"]
 *   HELD -->|"idle, saved"| GONE["Let go"]
 * ```
 */
import { cutWhole } from "@notorious/model";
import { MAX_SEARCH_CONTENT_TEXT, type SearchContentRequest } from "@notorious/protocol";
import { SearchIndex } from "./searchIndex.ts";
import {
  type ContentSegment,
  decodeContentSegment,
  decodeVersions,
  encodeContentSegment,
  encodeVersions,
  ENTRY_KIND,
} from "./contentSegment.ts";

/**
 * How long an asset's entries stay held after the last query or change that used them.
 */
export const CONTENT_IDLE_MS = 30_000;

/**
 * Which of a vault's content files: an asset's entries, or the vault's versions.
 */
export type ContentFile = "entries" | "versions";

/**
 * How the content side reaches its files, as the host keeps them for each vault: plain, sealed or
 * not at all. A read answers null for a file that is missing or cannot be used; a write and a
 * removal run after the writes asked for before them, and answer whether they were made.
 */
export interface ContentFiles {
  read(file: ContentFile, vault: string, name: string): Promise<Uint8Array | null>;
  write(file: ContentFile, vault: string, name: string, bytes: Uint8Array): Promise<boolean>;
  remove(file: ContentFile, vault: string, name: string): Promise<boolean>;
}

/**
 * One match in an asset's entry.
 */
export interface ContentHit {
  readonly asset: string;
  readonly entry: string;
  readonly score: number;
}

/**
 * What a query found in the assets it read.
 */
export interface ContentAnswer {
  readonly total: number;
  readonly hits: readonly ContentHit[];
  readonly words: ReadonlySet<string>;
}

/**
 * An asset's entries while they are held.
 */
interface Held {
  readonly vault: string;
  version: string;
  readonly index: SearchIndex;
  readonly characters: Map<string, number>;
  total: number;
  dirty: boolean;
  used: number;
}

/**
 * A vault's versions: as this session knows them, and as its versions file holds them.
 */
interface Versions {
  readonly known: Map<string, string>;
  readonly saved: Map<string, string>;
  dirty: boolean;
}

/**
 * The entries of every asset the worker is told about, held while they are used.
 */
export class ContentSearch {
  readonly #files: ContentFiles;
  readonly #idleMs: number;
  readonly #now: () => number;
  readonly #held = new Map<string, Held>();
  readonly #loading = new Map<string, Promise<Held | null>>();
  readonly #versions = new Map<string, Promise<Versions>>();
  #releaseTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The content side over `files`, letting go of an asset `idleMs` after its last use.
   */
  constructor(files: ContentFiles, idleMs = CONTENT_IDLE_MS, now: () => number = Date.now) {
    this.#files = files;
    this.#idleMs = idleMs;
    this.#now = now;
  }

  /**
   * The assets whose entries are held now.
   */
  get held(): string[] {
    return [...this.#held.keys()];
  }

  /**
   * Whether every asset of `assets` is held, so a query of them answers at once.
   */
  holdsAll(assets: Iterable<string>): boolean {
    for (const asset of assets) if (!this.#held.has(asset)) return false;
    return true;
  }

  /**
   * Stops the pending release, for a host that is let go.
   */
  close(): void {
    if (this.#releaseTimer !== null) clearTimeout(this.#releaseTimer);
    this.#releaseTimer = null;
  }

  /**
   * Applies one `search.content`, answering how many entries the asset then has. Removals go
   * first, so an entry removed and set in one message ends up set; an entry's text is cut to the
   * room `MAX_SEARCH_CONTENT_TEXT` leaves the asset, and one with no room is not kept.
   */
  async apply(request: SearchContentRequest): Promise<number> {
    const { vault, asset } = request;
    const held = request.replace
      ? this.#fresh(vault, asset, request.version)
      : (await this.#hold(vault, asset)) ?? this.#fresh(vault, asset, request.version);
    for (const key of request.removed) removeEntry(held, asset, key);
    for (const entry of request.set) {
      removeEntry(held, asset, entry.key);
      const room = MAX_SEARCH_CONTENT_TEXT - held.total;
      if (room <= 0) continue;
      const text = cutWhole(entry.text, room);
      held.index.set({ id: entry.key, board: asset, kind: ENTRY_KIND, title: "", text });
      held.characters.set(entry.key, text.length);
      held.total += text.length;
    }
    held.version = request.version;
    held.dirty = true;
    held.used = this.#now();
    (await this.#versionsOf(vault)).known.set(asset, request.version);
    this.#scheduleRelease();
    return held.index.sizeOf(asset);
  }

  /**
   * Forgets every entry of `asset` and removes what was saved for it.
   */
  async forget(vault: string, asset: string): Promise<void> {
    this.#held.delete(asset);
    const versions = await this.#versionsOf(vault);
    versions.known.delete(asset);
    if (versions.saved.delete(asset)) versions.dirty = true;
    await this.#files.remove("entries", vault, asset);
    await this.#saveVersions(vault, versions);
  }

  /**
   * Which of `assets` need reading again: those held or saved at another version, or not at all.
   */
  async stale(
    vault: string,
    assets: readonly { readonly asset: string; readonly version: string }[],
  ): Promise<string[]> {
    const versions = await this.#versionsOf(vault);
    return assets.filter(({ asset, version }) => versions.known.get(asset) !== version).map((
      { asset },
    ) => asset);
  }

  /**
   * Loads the saved entries of each asset of `wanted` that is not held, each from its vault's
   * files, so a query of them can answer.
   */
  async hold(wanted: ReadonlyMap<string, string>): Promise<void> {
    await Promise.all([...wanted].map(([asset, vault]) => this.#hold(vault, asset)));
  }

  /**
   * The best `limit` matches of `query` among the held entries of `assets`, best first, of two
   * equal scores the asset and then the entry first in order, and every word of the entries the
   * query read.
   */
  search(query: string, assets: Iterable<string>, limit: number): ContentAnswer {
    const words = new Set<string>();
    const hits: ContentHit[] = [];
    let total = 0;
    const now = this.#now();
    for (const asset of assets) {
      const held = this.#held.get(asset);
      if (held === undefined) continue;
      held.used = now;
      const answer = held.index.search(query, { limit });
      total += answer.total;
      for (const word of answer.words) words.add(word);
      for (const hit of answer.hits) hits.push({ asset, entry: hit.id, score: hit.score });
    }
    hits.sort((left, right) =>
      right.score - left.score || order(left.asset, right.asset) || order(left.entry, right.entry)
    );
    this.#scheduleRelease();
    return { total, hits: hits.slice(0, limit), words };
  }

  /**
   * Saves every asset whose entries changed, then each vault's versions, each write answering
   * whether it was made. An asset whose write failed (a full disk) stays held and is saved again.
   */
  saveAll(): Promise<boolean>[] {
    const writes: Promise<boolean>[] = [];
    const vaults = new Set<string>();
    for (const [asset, held] of this.#held) {
      if (!held.dirty) continue;
      held.dirty = false;
      vaults.add(held.vault);
      writes.push(this.#save(asset, held));
    }
    for (const vault of vaults) {
      writes.push(
        Promise.all(writes).then(async () =>
          this.#saveVersions(vault, await this.#versionsOf(vault))
        ),
      );
    }
    return writes;
  }

  /**
   * After `vault` changed how its files are kept: every held asset of it is saved again the new
   * way, and assets saved only the old way are forgotten, so they are read again.
   */
  async rekeyed(vault: string): Promise<void> {
    const versions = await this.#versionsOf(vault);
    for (const asset of [...versions.known.keys()]) {
      const held = this.#held.get(asset);
      if (held === undefined) versions.known.delete(asset);
      else held.dirty = true;
    }
    versions.saved.clear();
    versions.dirty = true;
  }

  /**
   * Writes `asset`'s entries, then records their version as saved.
   */
  async #save(asset: string, held: Held): Promise<boolean> {
    const entries = held.index.entriesOf(asset);
    const segment: ContentSegment = {
      asset,
      version: held.version,
      entries,
      characters: entries.map((entry) => held.characters.get(entry.id) ?? 0),
    };
    const written = await this.#files.write(
      "entries",
      held.vault,
      asset,
      encodeContentSegment(segment),
    );
    if (!written) {
      held.dirty = true;
      return false;
    }
    const versions = await this.#versionsOf(held.vault);
    versions.saved.set(asset, segment.version);
    versions.dirty = true;
    return true;
  }

  /**
   * Writes `vault`'s versions file when it changed.
   */
  async #saveVersions(vault: string, versions: Versions): Promise<boolean> {
    if (!versions.dirty) return true;
    versions.dirty = false;
    const written = await this.#files.write(
      "versions",
      vault,
      vault,
      encodeVersions(vault, versions.saved),
    );
    if (!written) versions.dirty = true;
    return written;
  }

  /**
   * An empty index for `asset`, held in place of what was held.
   */
  #fresh(vault: string, asset: string, version: string): Held {
    const held: Held = {
      vault,
      version,
      index: new SearchIndex(),
      characters: new Map(),
      total: 0,
      dirty: true,
      used: this.#now(),
    };
    this.#held.set(asset, held);
    return held;
  }

  /**
   * `asset`'s held entries, loading them from its saved file when none are held; null when none
   * are saved or the file cannot be used. Two loads of one asset share one read.
   */
  #hold(vault: string, asset: string): Promise<Held | null> {
    const held = this.#held.get(asset);
    if (held !== undefined) return Promise.resolve(held);
    const pending = this.#loading.get(asset);
    if (pending !== undefined) return pending;
    const load = this.#read(vault, asset).finally(() => this.#loading.delete(asset));
    this.#loading.set(asset, load);
    return load;
  }

  /**
   * Reads `asset`'s saved file into an index of its own. An asset set while the read ran keeps
   * what was set.
   */
  async #read(vault: string, asset: string): Promise<Held | null> {
    const bytes = await this.#files.read("entries", vault, asset);
    const segment = bytes === null ? null : decodeContentSegment(bytes, asset);
    const versions = await this.#versionsOf(vault);
    const now = this.#held.get(asset);
    if (now !== undefined) return now;
    if (segment === null || segment.version !== versions.known.get(asset)) {
      // A file missing, damaged or of another version than the vault's versions say: the asset
      // reads as needing a read, so the next check asks for it whole.
      versions.known.delete(asset);
      if (segment === null) return null;
    }
    const index = new SearchIndex();
    const characters = new Map<string, number>();
    let total = 0;
    segment.entries.forEach((entry, at) => {
      if (!index.setEntries(asset, entry)) return;
      const count = segment.characters[at] ?? 0;
      characters.set(entry.id, count);
      total += count;
    });
    const held: Held = {
      vault,
      version: segment.version,
      index,
      characters,
      total,
      dirty: false,
      used: this.#now(),
    };
    this.#held.set(asset, held);
    this.#scheduleRelease();
    return held;
  }

  /**
   * `vault`'s versions, read from its versions file the first time they are asked for.
   */
  #versionsOf(vault: string): Promise<Versions> {
    const known = this.#versions.get(vault);
    if (known !== undefined) return known;
    const read = this.#files.read("versions", vault, vault).then((bytes) => {
      const saved = (bytes === null ? null : decodeVersions(bytes, vault)) ?? new Map();
      return { known: new Map(saved), saved, dirty: false };
    });
    this.#versions.set(vault, read);
    return read;
  }

  /**
   * Lets go, after the idle time, of every saved asset no query or change used within it.
   */
  #scheduleRelease(): void {
    if (this.#releaseTimer !== null) return;
    this.#releaseTimer = setTimeout(() => {
      this.#releaseTimer = null;
      this.release();
    }, this.#idleMs);
  }

  /**
   * Lets go now of every saved asset unused for the idle time, and waits again for the rest.
   */
  release(): void {
    const now = this.#now();
    for (const [asset, held] of this.#held) {
      if (!held.dirty && now - held.used >= this.#idleMs) this.#held.delete(asset);
    }
    if (this.#held.size > 0) this.#scheduleRelease();
  }
}

/**
 * Takes entry `key` out of `held`, if it is there.
 */
function removeEntry(held: Held, asset: string, key: string): void {
  if (!held.index.remove(asset, key)) return;
  held.total -= held.characters.get(key) ?? 0;
  held.characters.delete(key);
}

/**
 * The order of two ids, for answers in one order on every run.
 */
function order(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
