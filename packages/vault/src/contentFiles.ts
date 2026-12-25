/**
 * @module
 * The vault worker's side of content documents (ADR-0436, ADR-0414 §3, #1666): it keeps no Loro
 * document of one. Loading reads the document's files and its crash journal once, hands the whole
 * state to the content actor and lets the copy go, keeping only where this replica writes next.
 * After that it takes two things on the document's port: each batch of changes, which goes to the
 * crash journal so a writer can be told done (ADR-0317), and the chunks the content actor cut
 * from its live copy, which it appends as this replica's next chunks. Once a save holds every
 * batch the port carried, the journal is cleared.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Actor as Content actor
 *   participant Files as Vault worker
 *   Files->>Actor: state (read once, then let go)
 *   Actor->>Files: batch 1, batch 2 (journal: kept 2)
 *   Actor->>Files: chunks cut through batch 2
 *   Files-->>Actor: saved 2 (journal cleared)
 * ```
 */
import {
  applyContentValueBetween,
  contentPlainValue,
  contentTypeOf,
  type ContentTypePart,
  contentValueEntries,
  contentVersion,
  createContentDocument,
  freeInTurn,
  MAX_COPIED_ENTRIES,
} from "@notorious/model";
import { yieldToEventLoop } from "@notorious/common";
import { type VaultStorage } from "@notorious/storage";
import { ArgumentError, LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";
import { ID_PATTERN, newId } from "./ids.ts";
import { ChunkAppender } from "./chunkAppender.ts";
import { boardFolder, DocumentStore } from "./document.ts";
import { DocumentError } from "./documentManifest.ts";
import { settleTrimmedChunks } from "./trimmedRebase.ts";
import type { CompactionQueue } from "./compaction.ts";
import { put as putSnapshot } from "./compactionFiles.ts";
import { snapshotHolds } from "./snapshotHolds.ts";
import type { BoardJournal } from "./journal.ts";
import { type JournalRead, NOTHING_READ, takeInRecords } from "./journalGaps.ts";

/**
 * Lets the worker's queue run (its pings, its other requests) before a large copy goes on.
 */
function yieldToQueue(): Promise<void> {
  return yieldToEventLoop();
}

/**
 * The most entries a value carried between vaults holds (#1674): a value crosses a thread as
 * text, so it is held far below a copy inside one vault.
 */
export const MAX_CARRIED_ENTRIES = 50_000;

/**
 * The most characters a value carried between vaults holds, as JSON text.
 */
export const MAX_CARRIED_TEXT = 8 * 1024 * 1024;

/**
 * The plain value in `json`, which came from outside: a record, or `vault.content-refused`.
 */
function parsedValue(json: string): Readonly<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new ArgumentError({
      code: "vault.content-refused",
      message: "the value to copy is not JSON",
      context: { argument: "json" },
    });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ArgumentError({
      code: "vault.content-refused",
      message: "a content value is a record of its roots",
      context: { argument: "json" },
    });
  }
  return Object.fromEntries(Object.entries(parsed));
}

/**
 * One load of a content document, told from another load of the same document by being another
 * object: a port keeps the one it was made for.
 */
export interface ContentLoad {
  /**
   * How many batches this load has taken in.
   */
  readonly received: number;
}

/**
 * A content document as the vault worker holds it once loaded: where it writes next, and how many
 * batches its port carried.
 */
interface LoadedContent extends ContentLoad {
  readonly appender: ChunkAppender;
  received: number;
  kept: Promise<boolean>;
}

/**
 * What loading a content document answers: its whole state, chunks and journal alike, and the
 * version its chunks alone hold, from which the content actor cuts the next chunk.
 */
export interface LoadedContentState {
  readonly state: Uint8Array;
  readonly saved: Uint8Array;
}

/**
 * How many documents' chunk folders one version request lists at once.
 */
export const VERSION_LISTS_AT_ONCE = 64;

/**
 * The content documents one vault worker has loaded.
 */
export class ContentFiles {
  readonly #storage: VaultStorage;
  readonly #replica: string;
  readonly #journal: BoardJournal | null;
  readonly #loaded = new Map<string, LoadedContent>();
  /**
   * Where an unloaded document is compacted, from its files, in a compaction worker (#2058).
   */
  readonly #compaction: CompactionQueue | null;

  constructor(
    storage: VaultStorage,
    replica: string,
    journal: BoardJournal | null,
    compaction: CompactionQueue | null = null,
  ) {
    this.#compaction = compaction;
    this.#storage = storage;
    this.#replica = replica;
    this.#journal = journal;
  }

  /**
   * Loads a content document: refused by name for an id that is not a content document's. A
   * document loaded again (its content worker restarted) starts afresh from its files.
   */
  async load(document: string): Promise<LoadedContentState> {
    const folder = boardFolder(document);
    const before = this.#loaded.get(document);
    // Appends still on their way from the last load land first, so the files are whole.
    await before?.appender.settled();
    const journaled = await this.#readJournal(document);
    const store = await this.#openContent(document, folder);
    const saved = store.document.version();
    // What the document lacks of its journal is in no chunk a save here writes, so it is noted, and
    // the next load reads it again.
    const lacking = takeInRecords(store.document, journaled.records);
    this.#journal?.gaps.opened(document, journaled, lacking);
    this.#loaded.set(document, {
      appender: new ChunkAppender(
        this.#storage,
        folder,
        this.#replica,
        store.nextChunk,
        () => store.inventory,
      ),
      received: 0,
      kept: Promise.resolve(true),
    });
    // A snapshot, never an update: a snapshot is exported and imported again lazily, about 70 ms
    // for 250,000 cells, where an update of the same document takes 3 s to export and import (#1677).
    const state = store.document.exportSnapshot();
    // The copy is let go at once, a document to a task (#1533): the content actor holds the live one.
    freeInTurn(store.document);
    return { state, saved };
  }

  /**
   * A content document's whole state, its chunks and its crash journal alike, read without loading
   * it for a content actor: nothing is kept, so a search's walk or an export reads it and lets it
   * go. Refused by name, as a load is, for an id that is not a content document's.
   */
  async read(document: string): Promise<Uint8Array> {
    const journaled = await this.#readJournal(document);
    const store = await this.#openContent(document, boardFolder(document));
    takeInRecords(store.document, journaled.records);
    const state = store.document.exportSnapshot();
    freeInTurn(store.document);
    return state;
  }

  /**
   * The name of each document's saved version (#1675, ADR-0414 §8): `c.` and the SHA-256 of its
   * chunk files' names, each `replica/chunk`, sorted, so any chunk written anywhere changes it and
   * no chunk is read to tell. A document with no chunk is named by the hash of no names.
   */
  async versionNames(documents: readonly string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    // The folders are listed VERSION_LISTS_AT_ONCE documents at a time: a listing waits on the
    // disk, not the processor, so many in flight finish in the time of a few.
    for (let start = 0; start < documents.length; start += VERSION_LISTS_AT_ONCE) {
      const batch = documents.slice(start, start + VERSION_LISTS_AT_ONCE);
      const named = await Promise.all(batch.map((document) => this.#versionName(document)));
      batch.forEach((document, at) => names.set(document, named[at] ?? ""));
    }
    return names;
  }

  /**
   * One document's version name, from its chunk folders' listings.
   */
  async #versionName(document: string): Promise<string> {
    const changes = `${boardFolder(document)}/changes`;
    const replicas = (await this.#storage.list(changes)).filter((entry) => entry.isFolder);
    const listed = await Promise.all(
      replicas.map((replica) => this.#storage.list(`${changes}/${replica.name}`)),
    );
    const chunks = replicas.flatMap((replica, at) =>
      (listed[at] ?? []).filter((chunk) => !chunk.isFolder).map((chunk) =>
        `${replica.name}/${chunk.name}`
      )
    );
    return await chunkSetName(chunks.sort());
  }

  /**
   * Makes a new content document of `type` (#1668, #1674): its folder and `doc.json`, then its
   * first state, made in this worker by the type's own `create` at data version `version` under
   * this replica's writer, so a signed vault takes it back on load (#2013), saved as this replica's
   * first chunk. Answers its id. A type no composed plugin registers, or a version of no form, is
   * refused by name before anything is written; a save that fails takes the folder away again, so a
   * full disk leaves no half document. Answers its id and the size of its first state.
   */
  async create(
    type: string,
    version: number,
  ): Promise<{ readonly document: string; readonly bytes: number }> {
    const joined = contentTypeOf(type);
    if (joined === undefined) {
      throw new ArgumentError({
        code: "vault.content-refused",
        message: "no plugin here registers that content type",
        context: { argument: "contentType" },
      });
    }
    if (!Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
      throw new ArgumentError({
        code: "vault.content-refused",
        message: "a content document starts at a data version from 1",
        context: { argument: "version" },
      });
    }
    const document = newId();
    const folder = boardFolder(document);
    await DocumentStore.create(this.#storage, folder, "content", joined.part.type);
    try {
      const store = await DocumentStore.open(this.#storage, folder, this.#replica);
      const state = createContentDocument(joined.part, version, this.#replica).exportSince(null);
      store.document.import(state);
      await store.save();
      freeInTurn(store.document);
      return { document, bytes: state.byteLength };
    } catch (error) {
      // With its doc.json gone the folder is no document, so nothing reads half of one; the
      // failure goes on to the caller.
      await this.#storage.remove(`${folder}/doc.json`).catch((removal: unknown) =>
        loggedFallback(removal, false, "vault-worker", ...FILE_SYSTEM_ERRORS)
      );
      throw error;
    }
  }

  /**
   * Opens the store of content document `document`: refused by name for a folder that is no
   * document and for a document of another kind.
   */
  async #openContent(document: string, folder: string): Promise<DocumentStore> {
    // A compaction under way removes files, so a document is never read while one runs.
    await this.#compaction?.settled();
    const opened = await DocumentStore.open(this.#storage, folder, this.#replica).catch(
      (error: unknown) => {
        // A folder with no doc.json is a document not synced here yet (Arriving, ADR-0404 §2): its
        // files come later, and nothing is created for it. Any other failure is the caller's.
        if (!(error instanceof DocumentError) || error.problem !== "not_a_document") throw error;
        throw new NotFoundError({
          code: "vault.content-arriving",
          message: `content document ${document} has not arrived in this vault yet`,
          context: { document },
        });
      },
    );
    // A device away past the retention gets its edits back before the document is read (ADR-0491).
    const store = await settleTrimmedChunks(opened);
    if (store.manifest.kind !== "content") {
      freeInTurn(store.document);
      throw new NotFoundError({
        code: "vault.unknown-content",
        message: `${document} is not a content document`,
        context: { document },
      });
    }
    return store;
  }

  /**
   * Reads the plain value of the content document `source` from its files and its crash journal,
   * with its type's part, its data version and its entries, refusing one this vault does not hold
   * (`vault.unknown-content`), of a type no plugin registers or with no data version
   * (`vault.content-refused`) and one of more than `limit` entries (`limit.exceeded` with its count
   * and the limit), each before anything is written. Only the value is read, never the history.
   */
  async #valueOf(source: string, limit: number): Promise<{
    readonly part: ContentTypePart;
    readonly version: number;
    readonly value: Readonly<Record<string, unknown>>;
    readonly entries: number;
  }> {
    const journaled = await this.#readJournal(source);
    const read = await this.#openContent(source, boardFolder(source));
    const joined = contentTypeOf(read.manifest.type ?? "");
    if (joined === undefined) {
      freeInTurn(read.document);
      throw new ArgumentError({
        code: "vault.content-refused",
        message: "no plugin here registers that content type",
        context: { argument: "contentType" },
      });
    }
    let value: Readonly<Record<string, unknown>>;
    let version: number;
    try {
      takeInRecords(read.document, journaled.records);
      version = contentVersion(read.document);
      value = contentPlainValue(read.document, joined.part);
    } finally {
      freeInTurn(read.document);
    }
    if (version < 1) {
      throw new ArgumentError({
        code: "vault.content-refused",
        message: "that content document holds no data version to copy",
        context: { argument: "version" },
      });
    }
    const entries = contentValueEntries(value);
    if (entries > limit) {
      throw new LimitExceededError({
        message: `that content holds ${entries} entries and a copy holds at most ${limit}`,
        context: { entries, limit },
      });
    }
    return { part: joined.part, version, value, entries };
  }

  /**
   * Makes a new content document that is a copy by value of `source` (#1674, ADR-0438): the
   * source's plain value, read here from its files and its crash journal, made again in a new
   * document of the same type at the same data version by the type's own generic edits, under
   * this replica's writer, and saved as its first chunk. Only the value is read, never the
   * source's history, which may hold text a person deleted, so the copy and its source share no
   * change and change apart. The value never leaves this worker. A source this vault does not
   * hold is refused `vault.unknown-content`, one of more than `limit` entries `limit.exceeded`
   * with its count and the limit, each before anything is written; a copy that fails midway or on
   * a full disk leaves no folder with a `doc.json`. Answers the new document's id, its type, its
   * size and how many entries it holds.
   */
  async copy(source: string, limit = MAX_COPIED_ENTRIES): Promise<{
    readonly document: string;
    readonly type: string;
    readonly bytes: number;
    readonly entries: number;
  }> {
    const { part, version, value, entries } = await this.#valueOf(source, limit);
    const made = await this.#makeFrom(part, version, value);
    return { ...made, type: part.type, entries };
  }

  /**
   * The plain value of `source` as JSON text, for a copy into another vault (#1674): the one
   * way a value leaves this worker, and only whole, within `MAX_CARRIED_ENTRIES` entries and
   * `MAX_CARRIED_TEXT` characters, else refused `limit.exceeded` with its count and the limit.
   * Answers the type, the data version, the entries and the text.
   */
  async carry(source: string): Promise<{
    readonly type: string;
    readonly version: number;
    readonly entries: number;
    readonly json: string;
  }> {
    const { part, version, value, entries } = await this.#valueOf(source, MAX_CARRIED_ENTRIES);
    const json = JSON.stringify(value);
    if (json.length > MAX_CARRIED_TEXT) {
      throw new LimitExceededError({
        message:
          `that content is ${json.length} characters and a copy across vaults holds at most ${MAX_CARRIED_TEXT}`,
        context: { entries: json.length, limit: MAX_CARRIED_TEXT, unit: "characters" },
      });
    }
    return { type: part.type, version, entries, json };
  }

  /**
   * Makes a new content document of `type` at `version` from the plain value `json` another vault
   * carried (#1674), as `copy` does from a document of this one. The text is a value from outside:
   * it must parse to a record, be within `MAX_CARRIED_ENTRIES`, and read as the type's own value,
   * each refused `vault.content-refused` or `limit.exceeded` before anything is written, a
   * value of the wrong form with nothing left behind. Answers the document's id, type, size and
   * entries.
   */
  async copyFromValue(type: string, version: number, json: string): Promise<{
    readonly document: string;
    readonly type: string;
    readonly bytes: number;
    readonly entries: number;
  }> {
    const joined = contentTypeOf(type);
    if (joined === undefined || !Number.isSafeInteger(version) || version < 1) {
      throw new ArgumentError({
        code: "vault.content-refused",
        message: "no plugin here registers that content type at that version",
        context: { argument: "contentType" },
      });
    }
    const value = parsedValue(json);
    const entries = contentValueEntries(value);
    if (entries > MAX_CARRIED_ENTRIES) {
      throw new LimitExceededError({
        message:
          `that content holds ${entries} entries and a copy across vaults holds at most ${MAX_CARRIED_ENTRIES}`,
        context: { entries, limit: MAX_CARRIED_ENTRIES },
      });
    }
    const made = await this.#makeFrom(joined.part, version, value);
    return { ...made, type: joined.part.type, entries };
  }

  /**
   * Writes a new document of `part` at `version` holding `value`, as `create` does, taking the
   * folder away again when any step fails.
   */
  async #makeFrom(
    part: ContentTypePart,
    version: number,
    value: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly document: string; readonly bytes: number }> {
    const document = newId();
    const folder = boardFolder(document);
    await DocumentStore.create(this.#storage, folder, "content", part.type);
    try {
      const copy = createContentDocument(part, version, this.#replica);
      // A large value is applied a plan at a time, the worker answering its pings between.
      await applyContentValueBetween(copy, part, value, `content.copy:${part.type}`, yieldToQueue);
      const state = copy.exportSince(null);
      freeInTurn(copy);
      const store = await DocumentStore.open(this.#storage, folder, this.#replica);
      store.document.import(state);
      await store.save();
      freeInTurn(store.document);
      return { document, bytes: state.byteLength };
    } catch (error) {
      await this.#storage.remove(`${folder}/doc.json`).catch((removal: unknown) =>
        loggedFallback(removal, false, "vault-worker", ...FILE_SYSTEM_ERRORS)
      );
      throw error;
    }
  }

  /**
   * Whether a content document is loaded.
   */
  has(document: string): boolean {
    return this.#loaded.has(document);
  }

  /**
   * Which load of a document is the one in use, or null when it is not loaded. A port remembers the
   * one it was made for, so what a failed content worker still had on its way is never counted as
   * the next one's.
   */
  loadOf(document: string): ContentLoad | null {
    return this.#loaded.get(document) ?? null;
  }

  /**
   * Takes in one batch of a loaded document's changes, into the crash journal; answers false for a
   * document not loaded. The batch is not read: the content actor holds the document.
   */
  append(document: string, update: Uint8Array): boolean {
    const loaded = this.#loaded.get(document);
    if (loaded === undefined) return false;
    loaded.received += 1;
    loaded.kept = this.#journal?.append(document, update) ?? Promise.resolve(true);
    return true;
  }

  /**
   * Settles with whether the last batch taken in is in the crash journal.
   */
  whenKept(document: string): Promise<boolean> {
    return this.#loaded.get(document)?.kept ?? Promise.resolve(false);
  }

  /**
   * Appends the chunks the content actor cut, which hold every batch up to the `through`-th of its
   * port; once they are written and no batch came after, the journal is cleared. The count is of the
   * batches of `load`, the one in use when left out, so a document loaded again since keeps its
   * journal: the chunks say nothing about the new load's batches.
   */
  async write(
    document: string,
    chunks: readonly Uint8Array[],
    through: number,
    snapshot?: Uint8Array,
    load: ContentLoad | null = this.loadOf(document),
  ): Promise<void> {
    const loaded = this.#loaded.get(document);
    if (loaded === undefined) return;
    await loaded.appender.append(chunks);
    const current = this.loadOf(document) === load;
    if (current && loaded.received === through) await this.#journal?.clear(document);
    if (snapshot !== undefined) await this.#keepSnapshot(loaded, chunks, snapshot);
  }

  /**
   * Writes the snapshot the content actor cut from its live copy beside the chunks just written,
   * the document's first (ADR-0441): a compaction that follows then reads this snapshot and the
   * chunks past it, never a whole history. It is written only when it holds every change of those
   * chunks (a stale one is refused), claims this replica's chunks through the last written, and is
   * left out, logged, when it cannot be written: the chunks are on disk either way.
   */
  async #keepSnapshot(
    loaded: LoadedContent,
    chunks: readonly Uint8Array[],
    snapshot: Uint8Array,
  ): Promise<void> {
    try {
      if (!snapshotHolds(snapshot, chunks)) {
        throw new ArgumentError({
          code: "vault.content-refused",
          message: "a snapshot the content actor cut does not hold the chunks it came with",
          context: { chunks: chunks.length, bytes: snapshot.byteLength },
        });
      }
      const claimed = new Map([[this.#replica, loaded.appender.nextChunk - 1]]);
      await putSnapshot(this.#storage, loaded.appender.folder, claimed, snapshot);
    } catch (error) {
      // The chunks are written, so a snapshot that is refused or cannot be written costs only the
      // work a later compaction does; a full disk is the vault's health to show.
      loggedFallback(error, undefined, "vault-worker", ...FILE_SYSTEM_ERRORS);
    }
  }

  /**
   * Lets a document go once every append asked for is on disk.
   */
  async unload(document: string): Promise<void> {
    const loaded = this.#loaded.get(document);
    if (loaded === undefined) return;
    await loaded.appender.settled();
    if (this.#loaded.get(document) !== loaded) return;
    this.#loaded.delete(document);
    void this.#journal?.release(document);
    this.#compaction?.queueFiles(this.#storage, boardFolder(document), this.#replica);
  }

  /**
   * What a document's crash journal holds. Read before the document's chunks, always: a save moves a
   * batch from the journal to a chunk, so read after them it could be found in neither (journal.ts).
   */
  async #readJournal(document: string): Promise<JournalRead> {
    return await this.#journal?.tryRead(document) ?? NOTHING_READ;
  }
}

/**
 * The id of every document folder under `docs/`, boards and content documents alike, so a crash
 * journal of a content document, which is in no tree, is kept while its folder is there. Null when
 * the folder cannot be listed, which is logged unless it is a file system's refusal: that is not the
 * same as no folders, and must never read as leave to remove their journals.
 */
export async function documentFolders(storage: VaultStorage): Promise<string[] | null> {
  const entries = await storage.list("docs").catch((error) =>
    loggedFallback(error, null, "vault-worker", ...FILE_SYSTEM_ERRORS)
  );
  if (entries === null) return null;
  return entries.flatMap((entry) =>
    entry.isFolder && ID_PATTERN.test(entry.name) ? [entry.name] : []
  );
}

/**
 * The name of a set of chunk names, sorted: `c.` and the SHA-256 of them, one a line, in hex.
 */
export async function chunkSetName(sorted: readonly string[]): Promise<string> {
  const bytes = new TextEncoder().encode(sorted.join("\n"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  return `c.${hex.join("")}`;
}
