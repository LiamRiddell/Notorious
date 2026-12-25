/**
 * @module
 * The CRDT behind our own small interface (AGENTS.md, Structure). A CRDT document is a data
 * structure that several writers edit apart and that always merges to the same result
 * (docs/architecture/vault-format.md). We use Loro, and this file and the schema modules
 * beside it are the only code that touches it; everything outside `@notorious/model` sees
 * `CrdtDocument`, bytes and plain values.
 */
import {
  ArgumentError,
  DisposedError,
  FormatError,
  isNotoriousError,
} from "@notorious/validation/errors";
import {
  type Change,
  decodeImportBlobMeta,
  type Frontiers,
  type JsonSchema,
  LoroDoc,
  type PeerID,
  VersionVector,
} from "loro-crdt";
import { isPeerOf, writerPeer } from "./writers.ts";

/**
 * Why a CRDT operation was refused.
 */
export type CrdtProblem =
  | "corrupt"
  | "history_trimmed"
  | "not_a_snapshot"
  | "too_large"
  | "unknown_version";

/**
 * Bytes that are not a usable CRDT update or snapshot, with the reason.
 */
export class CrdtError extends FormatError {
  readonly problem: CrdtProblem;

  constructor(problem: CrdtProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "crdt.unreadable", message, context: { problem }, cause: options.cause });
    this.name = "CrdtError";
    this.problem = problem;
  }
}

/**
 * The largest update or snapshot read in one piece: 256 MiB.
 */
export const MAX_BLOB_BYTES = 256 * 1024 * 1024;

/**
 * What an update or snapshot holds, read without importing it.
 */
export interface BlobMeta {
  readonly kind: "update" | "snapshot";
  /**
   * How many changes it carries.
   */
  readonly changes: number;
  /**
   * The earliest and latest change times, in seconds since 1970 (0 when not recorded).
   */
  readonly startTime: number;
  readonly endTime: number;
}

/**
 * What a header says its bytes carry: the writers with changes in them, and the version reached.
 */
export interface ChangeReach {
  readonly peers: readonly string[];
  readonly end: CrdtVersion;
}

/**
 * The result of importing bytes: `pending` when some changes wait for others not seen yet.
 */
export interface ImportResult {
  readonly pending: boolean;
}

/**
 * A version of a document: for each writer (its peer id as decimal text), how many of its
 * operations the version holds. A writer with none is left out.
 */
export type CrdtVersion = Readonly<Record<string, number>>;

/**
 * A writer's peer id as Loro gives it: a 64-bit number in decimal.
 */
const PEER_ID = /^(0|[1-9][0-9]{0,19})$/;

const LORO = new WeakMap<CrdtDocument, LoroDoc>();

/**
 * A point in a document's history to go back to with `revertTo`. Opaque outside this file.
 */
export interface CrdtMark {
  readonly mark: true;
}

const MARKS = new WeakMap<CrdtMark, Frontiers>();

/**
 * A random 64-bit peer id. Each open document gets its own, so two writers never share one.
 */
function randomPeer(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let peer = 0n;
  for (const byte of bytes) peer = (peer << 8n) | BigInt(byte);
  // Loro reserves the largest value; zero is avoided only for readability in tests.
  return peer === 0xffff_ffff_ffff_ffffn || peer === 0n ? 1n : peer;
}

function checkBytes(bytes: unknown): Uint8Array {
  if (!(bytes instanceof Uint8Array)) throw new CrdtError("corrupt", "expected bytes");
  if (bytes.byteLength > MAX_BLOB_BYTES) {
    throw new CrdtError(
      "too_large",
      `${bytes.byteLength} bytes is over the ${MAX_BLOB_BYTES} limit`,
    );
  }
  return bytes;
}

/**
 * One CRDT document.
 */
export class CrdtDocument {
  private constructor(document: LoroDoc) {
    LORO.set(this, document);
  }

  /**
   * A new, empty document with a fresh peer id that records change times. Given the `writer`
   * (this device's replica id), the peer id carries the writer's tag, so a vault can tell its
   * changes from any other device's (ADR-0404 §4, `writers.ts`); without one it is random, for a
   * document that is only read or never saved to a vault. `session` picks the peer's last 24 bits
   * instead of chance, for the tests that rebuild a device's own peer id.
   */
  static create(writer?: string, session?: () => number): CrdtDocument {
    const document = new LoroDoc();
    document.setPeerId(writer === undefined ? randomPeer() : writerPeer(writer, session));
    document.setRecordTimestamp(true);
    return new CrdtDocument(document);
  }

  /**
   * Reads what a blob holds without importing it; throws `corrupt` for damaged bytes.
   */
  static meta(bytes: Uint8Array): BlobMeta {
    checkBytes(bytes);
    try {
      const meta = decodeImportBlobMeta(bytes, true);
      return {
        kind: meta.mode === "update" ? "update" : "snapshot",
        changes: meta.changeNum,
        startTime: Number(meta.startTimestamp),
        endTime: Number(meta.endTimestamp),
      };
    } catch (error) {
      throw new CrdtError("corrupt", `not a readable change set (${message(error)})`, {
        cause: error,
      });
    }
  }

  /**
   * What an update carries, read without importing it; throws `corrupt` for damaged bytes. The
   * read costs more the more changes there are, so a caller with two questions keeps the answer.
   */
  static reachOf(bytes: Uint8Array): ChangeReach {
    checkBytes(bytes);
    try {
      const meta = decodeImportBlobMeta(bytes, false);
      const start = versionRecord(meta.partialStartVersionVector);
      const end = versionRecord(meta.partialEndVersionVector);
      const peers = Object.keys(end).filter((peer) => (end[peer] ?? 0) > (start[peer] ?? 0));
      return { peers, end };
    } catch (error) {
      throw new CrdtError("corrupt", `not a readable change set (${message(error)})`, {
        cause: error,
      });
    }
  }

  /**
   * The plain version the bytes `version()` gave name, or null when they are no version. A device's
   * seen mark carries its document's version this way (ADR-0491).
   */
  static recordOfVersion(version: Uint8Array): CrdtVersion | null {
    try {
      checkBytes(version);
      return versionRecord(VersionVector.decode(version));
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    }
  }

  /**
   * The version a whole document's bytes reach, read without importing them, as bytes to hand to
   * `exportSince`; null for damaged bytes. A board worker uses it to send a fresh vault worker
   * every change it lacks (ADR-0317).
   */
  static versionOf(bytes: Uint8Array): Uint8Array | null {
    try {
      checkBytes(bytes);
      return decodeImportBlobMeta(bytes, false).partialEndVersionVector.encode();
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    }
  }

  /**
   * True when `bytes` are a thinned snapshot: a snapshot that keeps the document whole but its
   * history only after a cut (ADR-0064). Damaged bytes are not one.
   */
  static isThinned(bytes: Uint8Array): boolean {
    try {
      checkBytes(bytes);
      return decodeImportBlobMeta(bytes, false).mode === "shallow-snapshot";
    } catch (error) {
      rethrowUnlessDamage(error);
      return false;
    }
  }

  /**
   * Imports one update or snapshot. Damaged bytes are refused whole; nothing is half applied.
   * Changes built on history this document has thinned away are refused as `history_trimmed`.
   */
  import(bytes: Uint8Array): ImportResult {
    checkBytes(bytes);
    try {
      const status = this.#document.import(bytes);
      return { pending: status.pending !== undefined && status.pending !== null };
    } catch (error) {
      throw importError(error, "the change set could not be read");
    }
  }

  /**
   * Imports many updates at once, which is much faster than one by one.
   */
  importBatch(blobs: readonly Uint8Array[]): ImportResult {
    if (blobs.length === 0) return { pending: false };
    for (const blob of blobs) checkBytes(blob);
    try {
      const status = this.#document.importBatch([...blobs]);
      return { pending: status.pending !== undefined && status.pending !== null };
    } catch (error) {
      throw importError(error, "a change set could not be read");
    }
  }

  /**
   * True when this document holds every change in `changes`: bytes, or what `reachOf` read of them.
   */
  includes(changes: Uint8Array | ChangeReach): boolean {
    const { end } = changes instanceof Uint8Array ? CrdtDocument.reachOf(changes) : changes;
    const reached = versionVectorOf(end);
    if (reached === null) return false;
    const order = this.#document.oplogVersion().compare(reached);
    return order !== undefined && order >= 0;
  }

  /**
   * The whole document, history included, as one snapshot that opens fast. Its bytes depend
   * on the order the changes arrived in; use `exportCanonicalSnapshot` where two devices must
   * write the same bytes.
   */
  exportSnapshot(): Uint8Array {
    this.#document.commit();
    return this.#document.export({ mode: "snapshot" });
  }

  /**
   * A snapshot whose bytes depend only on the changes it holds, never on the order they
   * arrived in, on which device made it, or on what the document exported before: the history
   * is exported as the CRDT's JSON update, which names every change and operation in full and in
   * an order every device shares, read into a fresh document, and that document's snapshot taken.
   * Compaction uses it so two devices write the same content-addressed file.
   *
   * The binary update is canonical in the order changes arrived in but not in this: it carries the
   * document's own tables, whose order follows how the document was built, and a plain snapshot
   * export rewrites them, so having exported one changed the next by a byte or two (#1432,
   * ADR-0351). The JSON route costs about three times the binary one and holds the update as text.
   *
   * A thinned document's history cannot be carried as one update: a fresh document would lose
   * its start. Its canonical snapshot is built from `base`, the thinned snapshot it was opened
   * from, with every later change read in as one update, so its bytes depend only on that base
   * and the changes. Without a base it is thinned again at its own start, which keeps the same
   * content but whose bytes follow the order its changes arrived in.
   */
  exportCanonicalSnapshot(base: Uint8Array | null = null): Uint8Array {
    this.#document.commit();
    if (this.#document.isShallow()) {
      return (base === null ? null : this.#rebuiltOn(base)) ??
        this.exportThinnedSnapshot(this.historyStart());
    }
    const fresh = new LoroDoc();
    try {
      carryHistory(this.#document, fresh, undefined);
      return fresh.export({ mode: "snapshot" });
    } finally {
      fresh.free();
    }
  }

  /**
   * This thinned document rebuilt on `base` and thinned at the same start, or null when `base`
   * is not a thinned snapshot this document grew from.
   */
  #rebuiltOn(base: Uint8Array): Uint8Array | null {
    if (!CrdtDocument.isThinned(base)) return null;
    const fresh = new LoroDoc();
    try {
      fresh.import(base);
      const start = fresh.shallowSinceFrontiers();
      if (!sameFrontiers(start, this.#document.shallowSinceFrontiers())) return null;
      // The changes since the base's version, in an order every device shares, so neither the
      // order they arrived in nor what this document exported before reaches the bytes.
      carryHistory(this.#document, fresh, fresh.oplogVersion());
      return fresh.export({ mode: "shallow-snapshot", frontiers: start });
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    } finally {
      fresh.free();
    }
  }

  /**
   * The changes made since `version`, or the whole document, as one update. A thinned document is
   * whole only as a snapshot: an update leaves out what it starts from (#4389).
   */
  exportSince(version: Uint8Array | null): Uint8Array {
    if (version === null && this.#document.isShallow()) return this.exportSnapshot();
    this.#document.commit();
    if (version === null) return this.#document.export({ mode: "update" });
    return this.#document.export({ mode: "update", from: VersionVector.decode(version) });
  }

  /**
   * The changes made since `version` (or all of them) as updates of at most `maxBytes` each, in
   * the order they are to be kept, with the version reached once each is kept. Changes that fit
   * in one update come as one, exactly as `exportSince` gives them. Otherwise the operations
   * since `version` are cut, writer by writer and in counter order, into spans whose updates
   * each fit; importing the updates in any order, or all at once, gives the same document, since
   * an update that builds on one not yet read waits for it. A single operation that alone is
   * larger than `maxBytes` cannot be cut and is refused as `too_large`.
   */
  exportSlices(version: Uint8Array | null, maxBytes: number): CrdtSlice[] {
    this.#document.commit();
    const whole = this.exportSince(version);
    const reached = this.version();
    if (whole.byteLength <= maxBytes) return [{ update: whole, version: reached }];
    const since = version === null
      ? new Map<PeerID, number>()
      : VersionVector.decode(version).toJSON();
    const spans: Span[] = [];
    for (const [peer, end] of this.#document.oplogVersion().toJSON()) {
      const start = since.get(peer) ?? 0;
      if (end > start) spans.push({ peer, counter: start, length: end - start });
    }
    if (spans.length === 0) return [{ update: whole, version: reached }];
    const running = new Map(since);
    const slices: CrdtSlice[] = [];
    for (const piece of this.#fitSpans(spans, maxBytes)) {
      for (const span of piece.spans) running.set(span.peer, span.counter + span.length);
      slices.push({ update: piece.update, version: new VersionVector(new Map(running)).encode() });
    }
    const last = slices[slices.length - 1];
    if (last !== undefined) slices[slices.length - 1] = { update: last.update, version: reached };
    return slices;
  }

  /**
   * The changes `writer` made since `version` (or all of them), as `exportSlices` cuts them, and
   * the peers of any other writer with changes since then. A replica's chunk holds only its own
   * writer's changes (ADR-0404 §4): the others came from their own chunks. The last slice's
   * version is the whole document's, so a save counts the other writers' changes as kept.
   */
  exportOwnSlices(
    version: Uint8Array | null,
    maxBytes: number,
    writer: string,
  ): { readonly slices: CrdtSlice[]; readonly others: string[] } {
    // Each writer's changes since `version`, split into the writer's own and the others'.
    this.#document.commit();
    const since = version === null
      ? new Map<PeerID, number>()
      : VersionVector.decode(version).toJSON();
    const own: Span[] = [];
    const others: string[] = [];
    for (const [peer, end] of this.#document.oplogVersion().toJSON()) {
      const start = since.get(peer) ?? 0;
      if (end <= start) continue;
      if (isPeerOf(peer, writer)) own.push({ peer, counter: start, length: end - start });
      else others.push(peer);
    }
    // Nothing new from anyone, or only from other writers: no slice, so no empty chunk is written.
    if (own.length === 0) return { slices: [], others };
    if (others.length === 0) return { slices: this.exportSlices(version, maxBytes), others };
    const running = new Map(since);
    const slices: CrdtSlice[] = [];
    for (const piece of this.#fitSpans(own, maxBytes)) {
      for (const span of piece.spans) running.set(span.peer, span.counter + span.length);
      slices.push({ update: piece.update, version: new VersionVector(new Map(running)).encode() });
    }
    const last = slices[slices.length - 1];
    if (last !== undefined) {
      slices[slices.length - 1] = { update: last.update, version: this.version() };
    }
    return { slices, others };
  }

  /**
   * `spans` as updates of at most `maxBytes`, halving any that is too large, in order.
   */
  #fitSpans(spans: Span[], maxBytes: number): Array<{ spans: Span[]; update: Uint8Array }> {
    const ranges = spans.map(({ peer, counter, length }) => ({
      id: { peer, counter },
      len: length,
    }));
    const update = this.#document.export({ mode: "updates-in-range", spans: ranges });
    if (update.byteLength <= maxBytes) return [{ spans, update }];
    const total = spans.reduce((sum, span) => sum + span.length, 0);
    if (total <= 1) {
      throw new CrdtError("too_large", `one operation is larger than ${maxBytes} bytes`);
    }
    const [left, right] = splitSpans(spans, Math.floor(total / 2));
    return [...this.#fitSpans(left, maxBytes), ...this.#fitSpans(right, maxBytes)];
  }

  /**
   * A snapshot that keeps the document whole but its history only after `version`: Loro's
   * shallow snapshot (ADR-0064). Two documents holding the same changes write the same bytes
   * for the same version. A version this document does not hold, or one before the history it
   * already starts at, is refused as `unknown_version`.
   */
  exportThinnedSnapshot(version: CrdtVersion): Uint8Array {
    this.#document.commit();
    const start = this.historyStart();
    if (Object.entries(start).some(([peer, count]) => (version[peer] ?? 0) < count)) {
      throw new CrdtError("unknown_version", "the document's history starts after that version");
    }
    try {
      const wanted = versionVectorOf(version);
      const order = wanted === null ? undefined : this.#document.oplogVersion().compare(wanted);
      if (wanted === null || order === undefined || order < 0) {
        throw new CrdtError("unknown_version", "the document does not hold that version");
      }
      const frontiers = this.#document.vvToFrontiers(wanted);
      return this.#document.export({ mode: "shallow-snapshot", frontiers });
    } catch (error) {
      if (error instanceof CrdtError) throw error;
      throw new CrdtError("unknown_version", `that version could not be read (${message(error)})`);
    }
  }

  /**
   * The version the document's history starts at: what a thinned snapshot it was opened from
   * holds whole, with no change kept one by one (ADR-0064). Empty for a document that holds
   * its whole history.
   */
  historyStart(): CrdtVersion {
    const document = this.#document;
    if (!document.isShallow()) return {};
    return versionRecord(document.frontiersToVV(document.shallowSinceFrontiers()));
  }

  /**
   * The version the changes in `bytes` (an update) build on: every change this document holds
   * that the first of them depends on. Null when `bytes` are not an update, or they build on
   * changes this document does not hold, or holds only thinned away.
   */
  dependenciesOf(bytes: Uint8Array): CrdtVersion | null {
    try {
      checkBytes(bytes);
      const meta = decodeImportBlobMeta(bytes, false);
      if (meta.mode !== "update") return null;
      // Loro refuses frontiers it does not hold, or holds only thinned away.
      return versionRecord(this.#document.frontiersToVV(meta.startFrontiers));
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    }
  }

  /**
   * The version this document has reached, as bytes to hand back to `exportSince`.
   */
  version(): Uint8Array {
    return this.#document.oplogVersion().encode();
  }

  /**
   * The version this document has reached as its frontiers, each `counter@peer` (ADR-0404 §5):
   * the short form a commit message names another document's version by. Empty for a document
   * with no change.
   */
  frontiers(): string[] {
    this.#document.commit();
    return this.#document.oplogFrontiers().map(({ peer, counter }) => `${counter}@${peer}`);
  }

  /**
   * Every change the history holds one by one, in causal order (by Lamport time, then writer):
   * the frontier it ends at, `counter@peer`, its message, and its time in milliseconds, which
   * nothing may be decided from (ADR-0404 §5). A thinned document lists only what it kept.
   */
  changes(): CrdtChange[] {
    this.#document.commit();
    const changes: (CrdtChange & { readonly lamport: number })[] = [];
    for (const [peer, list] of this.#document.getAllChanges()) {
      for (const change of list) {
        changes.push({
          frontier: `${change.counter + change.length - 1}@${peer}`,
          message: change.message ?? null,
          time: change.timestamp * 1_000,
          lamport: change.lamport,
        });
      }
    }
    changes.sort((left, right) =>
      left.lamport - right.lamport || left.frontier.localeCompare(right.frontier)
    );
    return changes.map(({ frontier, message, time }) => ({ frontier, message, time }));
  }

  /**
   * A copy of the document as it stood just before the first change whose message `matches`
   * (the earliest by Lamport time, then by writer, so every replica holding the same history
   * picks the same one), or null when no change matches or the history before it is no longer
   * held (a thinned document, ADR-0064). A step reads the numbers a migration took off a block
   * from this copy (ADR-0454, parity_23).
   */
  beforeFirstChange(matches: (message: string) => boolean): CrdtDocument | null {
    this.#document.commit();
    let first: Change | null = null;
    for (const list of this.#document.getAllChanges().values()) {
      for (const change of list) {
        if (change.message === undefined || !matches(change.message)) continue;
        const earlier = first === null || change.lamport < first.lamport ||
          (change.lamport === first.lamport && change.peer < first.peer);
        if (earlier) first = change;
      }
    }
    if (first === null) return null;
    try {
      return new CrdtDocument(this.#document.forkAt(first.deps));
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    }
  }

  /**
   * The version `frontiers` names, as bytes to hand to `at` and `exportSince`, or null when one
   * of them is not a frontier form or names a change this document does not hold.
   */
  versionOfFrontiers(frontiers: readonly string[]): Uint8Array | null {
    const ids: Frontiers = [];
    for (const frontier of frontiers) {
      const match = /^([0-9]{1,10})@([0-9]{1,20})$/.exec(frontier);
      if (match === null) return null;
      const [, counter = "", digits = ""] = match;
      const peer = `${BigInt(digits)}`;
      if (!isPeerId(peer)) return null;
      ids.push({ peer, counter: Number(counter) });
    }
    try {
      const vector = this.#document.frontiersToVV(ids);
      const held = this.#document.oplogVersion().compare(vector);
      return held === undefined || held < 0 ? null : vector.encode();
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    }
  }

  /**
   * A copy of the document as it stood at `version` (what `version()` returned, perhaps on
   * another device): every change `version` holds that this document also holds, and nothing
   * after. Changes in `version` this document lacks are left out, so a device that is ahead
   * reads as the point both share. Null when `version` cannot be read, or the document no
   * longer holds the history at that point (a thinned document, ADR-0064).
   */
  at(version: Uint8Array): CrdtDocument | null {
    try {
      checkBytes(version);
      const wanted = VersionVector.decode(version).toJSON();
      const held = this.#document.oplogVersion().toJSON();
      const shared = new Map<PeerID, number>();
      for (const [peer, count] of wanted) {
        const have = held.get(peer) ?? 0;
        if (Math.min(count, have) > 0) shared.set(peer, Math.min(count, have));
      }
      const frontiers = this.#document.vvToFrontiers(new VersionVector(shared));
      return new CrdtDocument(this.#document.forkAt(frontiers));
    } catch (error) {
      rethrowUnlessDamage(error);
      return null;
    }
  }

  /**
   * True when the document has changes since `version`.
   */
  changedSince(version: Uint8Array | null): boolean {
    this.#document.commit();
    if (version === null) return this.#document.oplogVersion().length() > 0;
    return this.#document.oplogVersion().compare(VersionVector.decode(version)) !== 0;
  }

  /**
   * Frees the document now, a board at a time, rather than leaving it to the runtime, which frees
   * every document let go since its last collection in one task (#1533, 340 to 375 ms for 100
   * boards of 1,000 blocks). Any later use is refused as a `DisposedError`; freeing again does
   * nothing.
   */
  free(): void {
    const document = LORO.get(this);
    if (document === undefined) return;
    LORO.delete(this);
    document.free();
  }

  /**
   * Becomes `other`: this document holds `other`'s state and history from now on, and `other` is
   * freed. A holder of this document keeps its reference and sees the new state, so a document
   * that took in files it must not keep (a newer schema this build cannot read, ADR-0600) is set
   * back to what the files it trusts hold, without handing a new document to everyone using it.
   * Loro subscriptions made on the old document do not carry over; subscribe again afterward.
   */
  replaceWith(other: CrdtDocument): void {
    const mine = this.#document;
    const theirs = other.#document;
    if (mine === theirs) return;
    LORO.set(this, theirs);
    LORO.delete(other);
    mine.free();
  }

  /**
   * Whether the document has been freed.
   */
  get freed(): boolean {
    return !LORO.has(this);
  }

  /**
   * One value of the document's `meta` map as it is stored, or undefined for none. A reader that
   * must not load Loro (the page's command plans, ADR-0504) reaches the map through this method of
   * the document it is handed, never through the model's modules.
   */
  metaValue(key: string): unknown {
    return this.#document.getMap("meta").get(key);
  }

  /**
   * Commits pending edits as one change, with an optional message for history.
   */
  commit(message?: string): void {
    if (message !== undefined) this.#document.setNextCommitMessage(message.slice(0, 1000));
    this.#document.commit();
  }

  /**
   * Commits pending edits and marks the point reached, to go back to with `revertTo`.
   */
  mark(): CrdtMark {
    this.#document.commit();
    const mark: CrdtMark = Object.freeze({ mark: true });
    MARKS.set(mark, this.#document.oplogFrontiers());
    return mark;
  }

  /**
   * Undoes every edit since `mark`, committed or not, as a new change: history is never
   * rewritten, so replicas that saw the edits converge on the undone state too.
   */
  revertTo(mark: CrdtMark, message?: string): void {
    const frontiers = MARKS.get(mark);
    if (frontiers === undefined) {
      throw new ArgumentError({
        message: "not a mark of this document",
        context: { argument: "mark" },
      });
    }
    this.#document.commit();
    this.#document.revertTo(frontiers);
    this.commit(message);
  }

  /**
   * How many changes the history holds.
   */
  changeCount(): number {
    return this.#document.changeCount();
  }

  /**
   * How many operations the history holds, every writer's together.
   */
  operationCount(): number {
    return this.#document.opCount();
  }

  /**
   * Imports many updates as `importBatch` does, but one change at a time, in an order that keeps
   * every change after the ones it depends on. It is for a large document with many writers
   * (ADR-0414 §6): Loro applies one writer's run of changes on its fast linear path, but takes a
   * slow path over the whole history for an import that mixes writers, which measured 4.4 s for
   * 3,000 edits by 15 writers on a 1,000,000-cell document against 1.8 s one change at a time.
   *
   * The updates go first into a detached copy, which keeps only the history and so takes them in
   * milliseconds; each change the copy holds past this document is then carried across alone.
   * Changes waiting on others not seen yet stay out, and the result says so.
   */
  importChangesInOrder(blobs: readonly Uint8Array[]): ImportResult {
    if (blobs.length === 0) return { pending: false };
    for (const blob of blobs) checkBytes(blob);
    // A detached copy takes the updates into its history without applying them to any state.
    const copy = this.#document.fork();
    try {
      copy.detach();
      let pending = false;
      try {
        const status = copy.importBatch([...blobs]);
        pending = status.pending !== undefined && status.pending !== null;
      } catch (error) {
        throw importError(error, "a change set could not be read");
      }
      // Each change this document lacks is carried across alone, after the ones it builds on.
      for (const span of spansInOrder(copy, this.#document.oplogVersion())) {
        const update = copy.export({
          mode: "updates-in-range",
          spans: [{ id: { peer: span.peer, counter: span.counter }, len: span.length }],
        });
        try {
          this.#document.import(update);
        } catch (error) {
          throw importError(error, "a change could not be applied");
        }
      }
      return { pending };
    } finally {
      copy.free();
    }
  }

  get #document(): LoroDoc {
    const document = LORO.get(this);
    if (document === undefined) {
      throw new DisposedError({ message: "CrdtDocument used after it was freed" });
    }
    return document;
  }
}

/**
 * One change of a document's history, as `CrdtDocument.changes` lists it.
 */
export interface CrdtChange {
  /**
   * The frontier the change ends at, `counter@peer`: the document's version right after it, as
   * far as its own writer goes.
   */
  readonly frontier: string;
  readonly message: string | null;
  readonly time: number;
}

/**
 * A run of one writer's operations: `length` of them from `counter`.
 */
interface Span {
  readonly peer: PeerID;
  readonly counter: number;
  readonly length: number;
}

/**
 * One update of a document's changes and the version the document has reached once it and the
 * updates before it are kept.
 */
export interface CrdtSlice {
  readonly update: Uint8Array;
  readonly version: Uint8Array;
}

/**
 * `spans` cut after `count` operations, into the ones before and the ones after.
 */
function splitSpans(spans: Span[], count: number): [Span[], Span[]] {
  const before: Span[] = [];
  const after: Span[] = [];
  let left = count;
  for (const span of spans) {
    if (left >= span.length) {
      before.push(span);
      left -= span.length;
    } else if (left > 0) {
      before.push({ peer: span.peer, counter: span.counter, length: left });
      after.push({
        peer: span.peer,
        counter: span.counter + left,
        length: span.length - left,
      });
      left = 0;
    } else {
      after.push(span);
    }
  }
  return [before, after];
}

/**
 * The changes `source` holds past `from`, one span per change, in Lamport order and then by
 * writer: every change's dependencies have a smaller Lamport time, so each comes after them. A
 * change `from` already holds part of starts where `from` ends.
 */
function spansInOrder(source: LoroDoc, from: VersionVector): Span[] {
  const known = from.toJSON();
  const found: Array<Span & { readonly lamport: number }> = [];
  for (const [peer, end] of source.oplogVersion().toJSON()) {
    let counter = known.get(peer) ?? 0;
    while (counter < end) {
      const change = source.getChangeAt({ peer, counter });
      const length = change.counter + change.length - counter;
      // A change Loro answers that does not reach past `counter` would loop forever.
      if (length <= 0) throw new CrdtError("corrupt", "a change does not hold its own operation");
      found.push({ peer, counter, length, lamport: change.lamport + (counter - change.counter) });
      counter += length;
    }
  }
  return found.sort((left, right) =>
    left.lamport - right.lamport || (left.peer < right.peer ? -1 : left.peer > right.peer ? 1 : 0)
  );
}

/**
 * True when two frontiers name the same changes, in any order.
 */
function sameFrontiers(left: Frontiers, right: Frontiers): boolean {
  const key = (frontiers: Frontiers) =>
    frontiers.map(({ peer, counter }) => `${peer}:${counter}`).sort().join(",");
  return key(left) === key(right);
}

/**
 * An import's error as a `CrdtError`: changes that build on history the document thinned away
 * are `history_trimmed`, anything else `corrupt`.
 */
function importError(error: unknown, what: string): CrdtError {
  const reason = message(error);
  return /not included in the shallow history/i.test(reason)
    ? new CrdtError("history_trimmed", `${what}: it builds on history thinned away (${reason})`, {
      cause: error,
    })
    : new CrdtError("corrupt", `${what} (${reason})`, { cause: error });
}

/**
 * Rethrows `error` unless it is a sign of bytes that do not read: a `CrdtError` from the checks
 * here, or whatever Loro threw while it read them. Any other NotoriousError (a document used
 * after it was freed) is a fault in the caller, never damage, and goes on.
 */
function rethrowUnlessDamage(error: unknown): void {
  if (isNotoriousError(error) && !(error instanceof CrdtError)) throw error;
}

/**
 * The history of `source` since `since` (all of it without one) as the CRDT's JSON update, its
 * changes in the order of their writers and counters, or null when the JSON cannot carry it (a
 * number past what JavaScript holds exactly). The JSON names every change and operation in full,
 * with no table whose order follows how the document was built; the binary update does not (#1432,
 * ADR-0351). Without peer compression its changes are listed by writer in the order the writers
 * first arrived, so they are put in an order every device shares.
 */
function canonicalUpdate(source: LoroDoc, since: VersionVector | undefined): JsonSchema | null {
  let update: JsonSchema;
  try {
    update = source.exportJsonUpdates(since, undefined, false);
  } catch (error) {
    // Loro refuses to hand a number it cannot represent to JavaScript; anything else goes on.
    if (!isUnrepresentableNumber(error)) throw error;
    return null;
  }
  return { ...update, changes: [...update.changes].sort(byWriterThenCounter) };
}

/**
 * Whether `error` is Loro saying a number is past what JavaScript represents.
 */
function isUnrepresentableNumber(error: unknown): boolean {
  return error instanceof Error && error.message.includes("can't be represented as a JavaScript");
}

/**
 * Orders changes by their writer's id, as a number, and then by counter.
 */
function byWriterThenCounter(first: { readonly id: string }, second: { readonly id: string }) {
  const [firstCounter = "", firstPeer = ""] = first.id.split("@");
  const [secondCounter = "", secondPeer = ""] = second.id.split("@");
  return comparePeerIds(firstPeer, secondPeer) || Number(firstCounter) - Number(secondCounter);
}

/**
 * Reads the history of `source` since `since` into `into` in the order every device shares, so
 * the snapshot `into` then gives depends on the changes alone. A history the JSON cannot carry, or
 * that did not all arrive, is read as the binary update: right, and canonical in the order changes
 * arrived in but not in what the document exported before.
 */
function carryHistory(source: LoroDoc, into: LoroDoc, since: VersionVector | undefined): void {
  const update = canonicalUpdate(source, since);
  if (update !== null) {
    into.importJsonUpdates(update);
    if (into.oplogVersion().compare(source.oplogVersion()) === 0) return;
  }
  into.import(
    source.export(since === undefined ? { mode: "update" } : { mode: "update", from: since }),
  );
}

/**
 * The Loro document behind a CrdtDocument. For the schema modules in this package only.
 */
export function loroOf(document: CrdtDocument): LoroDoc {
  const loro = LORO.get(document);
  if (loro === undefined) {
    throw new ArgumentError({ message: "not a CrdtDocument", context: { argument: "document" } });
  }
  return loro;
}

/**
 * Whether a document holds the root container `name`, as its shallow value would list it, read
 * without building that value. Building it walks the change in progress, so a check made for
 * each edit of one change grew with the change: removing 10,000 blocks took seconds (#1324).
 * Asking for the path records nothing, unlike asking for the map. A name holding a `/` is a path
 * to a container inside a root, never a root, so it is none. For this package only.
 */
export function hasRoot(loro: LoroDoc, name: string): boolean {
  return name !== "" && !name.includes("/") && loro.getByPath(name) !== undefined;
}

/**
 * A Loro version vector as a plain version, its writers in numeric order. For this package only.
 */
export function versionRecord(vector: VersionVector): CrdtVersion {
  const entries: [string, number][] = [];
  for (const [peer, count] of vector.toJSON()) {
    if (count > 0) entries.push([String(peer), count]);
  }
  entries.sort(([left], [right]) => comparePeerIds(left, right));
  return Object.fromEntries(entries);
}

/**
 * A plain version as a Loro version vector, or null when it names a writer by something other
 * than a peer id or holds a count that is not a whole number. For this package only.
 */
export function versionVectorOf(version: CrdtVersion): VersionVector | null {
  const entries = new Map<PeerID, number>();
  for (const [peer, count] of Object.entries(version)) {
    if (!isPeerId(peer) || !Number.isSafeInteger(count) || count < 0) return null;
    if (count > 0) entries.set(peer, count);
  }
  return new VersionVector(entries);
}

/**
 * Orders peer ids, which Loro gives as decimal text, by their numeric value. For this package
 * only.
 */
export function comparePeerIds(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Whether a text is a peer id as Loro writes one. For this package only.
 */
export function isPeerId(value: string): value is PeerID {
  return PEER_ID.test(value);
}

function message(error: unknown): string {
  // Loro throws some refusals as plain text rather than as an Error.
  if (typeof error === "string") return error.slice(0, 200);
  return error instanceof Error ? error.message.slice(0, 200) : "unknown error";
}
