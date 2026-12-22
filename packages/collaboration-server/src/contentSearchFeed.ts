/**
 * @module
 * The content actor's change stream to search (#1675, ADR-0414 §8): what a hosted content
 * document holds as search entries, posted from the content worker as the notice
 * `content.searchEntries` when the document opens and, a pause after the last kept edit or undo,
 * once for a burst of them. The entries come from the type's own readers, which run whatever the
 * plugin switch says (ADR-0406 §2), and are capped by the core (`contentSearchEntries`). The
 * version names the document's state: a hash of its version vector, the same for the same state
 * on every device. The core hands the notice to the search worker for the document's vault.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["content.open"] --> NOW["read now"]
 *   EDIT["edit or undo kept"] --> PAUSE["wait SEARCH_FEED_PAUSE_MS<br/>a burst is one read"]
 *   PAUSE --> NOW
 *   NOW --> READ["contentSearchEntries<br/>and the state's hash"]
 *   READ --> NOTICE["content.searchEntries<br/>to the core"]
 *   CLOSE["content.close"] --> FORGET["the pending read is dropped"]
 * ```
 */
import { contentSearchEntries, type CrdtDocument, type SearchEntry } from "@notorious/model";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * How long after the last kept edit a document's entries are read again: a run of keystrokes is
 * read once, and search stays a moment behind the typing, never in its way.
 */
export const SEARCH_FEED_PAUSE_MS = 400;

/**
 * The notice the worker posts: a document's entries at a version.
 */
export interface SearchEntriesNotice {
  readonly type: "content.searchEntries";
  readonly document: string;
  readonly version: string;
  readonly entries: readonly SearchEntry[];
}

/**
 * A hosted document as the feed reads it: its CRDT document and its content type.
 */
export interface FedDocument {
  readonly document: CrdtDocument;
  readonly type: string;
}

/**
 * Whether search must hear a document as it opens, from the version its chunks hold (`saved`, as
 * the core passes it) and the version the opened document is at. A document opened exactly as
 * saved is indexed already, by the walk at attach (#2079), and reading all of it here decoded every
 * bucket of a table for nothing (#1667). Anything else feeds: a version that is missing, empty
 * while the document is not, of another length or another byte (a state only the crash journal
 * held, a stale or foreign version): when it is not certain the two match, search hears.
 */
export function needsOpenFeed(
  saved: Uint8Array | null | undefined,
  version: Uint8Array,
): boolean {
  if (!(saved instanceof Uint8Array) || saved.byteLength === 0) return true;
  if (saved.byteLength !== version.byteLength) return true;
  for (let index = 0; index < saved.byteLength; index++) {
    if (saved[index] !== version[index]) return true;
  }
  return false;
}

/**
 * The name of a state with version vector `version`: `v.` and its SHA-256, in hex.
 */
export async function contentVersionName(version: Uint8Array): Promise<string> {
  // A copy into an ArrayBuffer of its own, as digest takes it.
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(version));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  return `v.${hex.join("")}`;
}

/**
 * Reads hosted documents' entries for search and posts them.
 */
export class ContentSearchFeed {
  readonly #post: (notice: SearchEntriesNotice) => void;
  readonly #pauseMs: number;
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * The version each document's entries were last posted at, so a read that finds the same
   * state posts nothing.
   */
  readonly #posted = new Map<string, string>();
  /**
   * Each document's latest read, so a slower earlier one never posts over it.
   */
  readonly #latest = new Map<string, number>();
  #reads = 0;
  #closed = false;

  constructor(post: (notice: SearchEntriesNotice) => void, pauseMs = SEARCH_FEED_PAUSE_MS) {
    this.#post = post;
    this.#pauseMs = pauseMs;
  }

  /**
   * Reads `document`'s entries now, as it opens.
   */
  now(document: string, fed: FedDocument): Promise<void> {
    this.#cancel(document);
    return this.#read(document, fed);
  }

  /**
   * Reads `document`'s entries a pause after its last change; a change in the pause starts it
   * again.
   */
  changed(document: string, fed: FedDocument): void {
    if (this.#closed) return;
    this.#cancel(document);
    this.#timers.set(
      document,
      setTimeout(() => {
        this.#timers.delete(document);
        void this.#read(document, fed);
      }, this.#pauseMs),
    );
  }

  /**
   * Drops `document`'s pending read, as it closes. Its entries stay with search, saved there.
   */
  forget(document: string): void {
    this.#cancel(document);
    this.#posted.delete(document);
    this.#latest.delete(document);
  }

  /**
   * Drops every pending read; nothing is posted after.
   */
  close(): void {
    this.#closed = true;
    for (const document of [...this.#timers.keys()]) this.#cancel(document);
  }

  #cancel(document: string): void {
    const timer = this.#timers.get(document);
    if (timer !== undefined) clearTimeout(timer);
    this.#timers.delete(document);
  }

  /**
   * Reads and posts once: the state and its entries are taken together, then named, and only the
   * document's latest read posts. A read that fails is logged and posts nothing: search keeps
   * what it had, and the next change reads again.
   */
  async #read(document: string, fed: FedDocument): Promise<void> {
    const read = ++this.#reads;
    this.#latest.set(document, read);
    try {
      const state = fed.document.version();
      const entries = contentSearchEntries(fed.type, fed.document);
      const version = await contentVersionName(state);
      if (this.#closed || this.#latest.get(document) !== read) return;
      if (this.#posted.get(document) === version) return;
      this.#posted.set(document, version);
      this.#post({ type: "content.searchEntries", document, version, entries });
    } catch (error) {
      logFailure(error, "content-worker");
    }
  }
}
