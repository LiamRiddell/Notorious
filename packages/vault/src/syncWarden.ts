/**
 * @module
 * The vault worker's word to the sync worker (ADR-0444, #1680, ADR-0404 §7): the sync worker
 * parses no vault content, so it asks here which files gone from one side the vault's rules
 * removed, and which of this device's files are never sent. A file counts as removed only when a
 * newer file on this device that opens and verifies stands for it:
 *
 * - a replica's chunk, when a later chunk of that replica verifies under the ledger and either a
 *   signed snapshot covers the chunk or a verified later chunk withdraws it (ADR-0408 §3), as
 *   compaction removes a replica's chunks but its last only once a snapshot holds them;
 * - a seen mark, when a later mark of its device reads;
 * - a snapshot, when another signed snapshot covering at least as much reads;
 * - an archive piece, when another piece of the folder reads.
 *
 * While this device holds a chunk of its own that a thinned snapshot left out (`history_trimmed`,
 * ADR-0491), no snapshot of that document and no chunk of another device is vouched for: the older
 * board is what the chunk is rebased from, so a pass sends it again rather than drop it. The files
 * go once the rebase has written its chunk.
 *
 * Anything else, and any path outside the vault path schema, is never vouched for, so a pass brings
 * it back or sends it again. A keyless backend that dropped a chunk and planted a higher number
 * therefore gets the chunk back from every device that holds it.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["warden.superseded<br/>docs/D/changes/R/000003.chg"] --> LATER{"a later chunk of R<br/>verifies here?"}
 *   LATER -->|no| KEEP["not vouched:<br/>brought back or sent again"]
 *   LATER -->|yes| COVER{"a signed snapshot covers 3,<br/>or a verified later chunk withdraws it?"}
 *   COVER -->|no| KEEP
 *   COVER -->|yes| VOUCH["vouched: removed by the rules"]
 * ```
 */
import { errorReply, WARDEN_ASK, type WardenAsk, type WardenReply } from "@notorious/protocol";
import { isStorageError, StorageMissingError, type VaultStorage } from "@notorious/storage";
import { check, ownField } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { CrdtDocument, CrdtError } from "@notorious/model";
import { decodeArchivePiece } from "./archive.ts";
import {
  type ChunkBlob,
  listChunkNumbers,
  listFiles,
  readCheckedChunk,
  type ReadSnapshot,
  readSnapshots,
} from "./documentFiles.ts";
import { readChunkName, VaultFileError } from "./files.ts";
import { latestSeen, readSeenName } from "./seen.ts";
import { trustOf } from "./trust.ts";
import type { HeldChunks } from "./heldChunks.ts";
import { heldAmong } from "./heldPolicy.ts";

/**
 * A document folder of the vault: a document's own, or one of the vault's own documents.
 */
const FOLDER = "(docs/[0-9A-Za-z]{26}|tree|threads|assets)";

/**
 * A replica's id.
 */
const REPLICA = "([0-9A-HJKMNP-TV-Z]{26})";

const CHUNK_PATH = new RegExp(`^${FOLDER}/changes/${REPLICA}/([0-9]{6,10}\\.chg)$`);
const SEEN_PATH = new RegExp(`^${FOLDER}/seen/${REPLICA}/([0-9]{6,10}\\.seen)$`);
const SNAPSHOT_PATH = new RegExp(`^${FOLDER}/snapshots/([0-9a-f]{64}\\.snap)$`);
const HISTORY_PATH = new RegExp(`^${FOLDER}/history/([0-9a-f]{64}\\.hist)$`);

/**
 * What one question has read of one document folder, so a long list reads each file once.
 */
class FolderLook {
  readonly #storage: VaultStorage;
  readonly #folder: string;
  #snapshots: Promise<ReadSnapshot[]> | null = null;
  readonly #chunks = new Map<string, Promise<ChunkBlob[]>>();
  readonly #seen = new Map<string, Promise<number>>();
  #pieces: Promise<string[]> | null = null;
  #trimmed: Promise<boolean> | null = null;

  constructor(storage: VaultStorage, folder: string) {
    this.#storage = storage;
    this.#folder = folder;
  }

  /**
   * The folder's snapshots that read and, in a vault with a ledger, an admitted device signed.
   */
  snapshots(): Promise<ReadSnapshot[]> {
    this.#snapshots ??= readSnapshots(this.#storage, this.#folder, null);
    return this.#snapshots;
  }

  /**
   * `replica`'s chunks on disk that read and verify under the ledger, in number order.
   */
  verifiedChunks(replica: string): Promise<ChunkBlob[]> {
    let chunks = this.#chunks.get(replica);
    if (chunks === undefined) {
      chunks = this.#readChunks(replica);
      this.#chunks.set(replica, chunks);
    }
    return chunks;
  }

  /**
   * The number of `replica`'s newest seen mark that reads, or 0.
   */
  newestSeen(replica: string): Promise<number> {
    let newest = this.#seen.get(replica);
    if (newest === undefined) {
      newest = latestSeen(this.#storage, this.#folder, replica).then((mark) => mark?.number ?? 0);
      this.#seen.set(replica, newest);
    }
    return newest;
  }

  /**
   * True when this device holds a chunk of its own that the folder's best thinned snapshot cannot
   * take in, because it builds on history that snapshot dropped (ADR-0491). False for a vault
   * opened without this device's key.
   */
  ownChunkTrimmed(): Promise<boolean> {
    this.#trimmed ??= this.#findTrimmed();
    return this.#trimmed;
  }

  /**
   * True when the chunks of `replica`, another device, must stay for this device's rebase.
   */
  async protectsChunkOf(replica: string): Promise<boolean> {
    const trust = trustOf(this.#storage);
    return trust !== null && replica !== trust.replica && await this.ownChunkTrimmed();
  }

  async #findTrimmed(): Promise<boolean> {
    const trust = trustOf(this.#storage);
    if (trust === null) return false;
    const snapshots = await this.snapshots();
    const thinned = snapshots.find((snapshot) => snapshot.thinned);
    if (thinned === undefined) return false;
    const covered = Math.max(
      0,
      ...snapshots.map((snapshot) => snapshot.coverage.get(trust.replica) ?? 0),
    );
    const chunks = await this.verifiedChunks(trust.replica);
    const withdrawn = new Set(chunks.flatMap((chunk) => chunk.withdrawn));
    const document = CrdtDocument.create();
    try {
      document.import(thinned.state);
      for (const chunk of chunks) {
        if (chunk.number <= covered || withdrawn.has(chunk.number)) continue;
        if (!this.#imports(document, chunk.bytes)) return true;
      }
      return false;
    } finally {
      document.free();
    }
  }

  /**
   * False when `bytes` build on history `document` thinned away; true when they go in or wait for
   * changes not here yet.
   */
  #imports(document: CrdtDocument, bytes: Uint8Array): boolean {
    try {
      document.import(bytes);
      return true;
    } catch (error) {
      if (error instanceof CrdtError && error.problem === "history_trimmed") return false;
      if (error instanceof CrdtError) return true;
      throw error;
    }
  }

  /**
   * The names of the folder's archive pieces that read.
   */
  pieces(): Promise<string[]> {
    this.#pieces ??= this.#readPieces();
    return this.#pieces;
  }

  async #readChunks(replica: string): Promise<ChunkBlob[]> {
    const trust = trustOf(this.#storage);
    const verified: ChunkBlob[] = [];
    for (const number of await listChunkNumbers(this.#storage, this.#folder, replica)) {
      try {
        verified.push(
          await readCheckedChunk(this.#storage, trust, this.#folder, replica, number),
        );
      } catch (error) {
        // A chunk refused by its check, or gone since the list, vouches for nothing.
        if (!(error instanceof VaultFileError || error instanceof StorageMissingError)) throw error;
      }
    }
    return verified;
  }

  async #readPieces(): Promise<string[]> {
    const read: string[] = [];
    for (const name of await listFiles(this.#storage, `${this.#folder}/history`)) {
      if (!name.endsWith(".hist")) continue;
      try {
        await decodeArchivePiece(await this.#storage.read(`${this.#folder}/history/${name}`), name);
        read.push(name);
      } catch (error) {
        if (!(error instanceof VaultFileError || isStorageError(error))) throw error;
      }
    }
    return read;
  }
}

/**
 * True when the vault's rules removed `replica`'s chunk `number` of the folder: a later chunk of
 * the replica verifies here, and a signed snapshot covers the chunk or a verified later chunk
 * withdraws it.
 */
async function chunkSuperseded(look: FolderLook, replica: string, number: number) {
  const later = (await look.verifiedChunks(replica)).filter((chunk) => chunk.number > number);
  if (later.length === 0) return false;
  if (later.some((chunk) => chunk.withdrawn.includes(number))) return true;
  return (await look.snapshots()).some((snapshot) =>
    (snapshot.coverage.get(replica) ?? 0) >= number
  );
}

/**
 * True when the vault's rules removed the snapshot `name`: another signed snapshot reads here
 * that covers at least what this one covers, where this one still reads.
 */
async function snapshotSuperseded(look: FolderLook, name: string): Promise<boolean> {
  const snapshots = await look.snapshots();
  const own = snapshots.find((snapshot) => snapshot.name === name);
  return snapshots.some((other) => {
    if (other.name === name) return false;
    if (own === undefined) return true;
    return [...own.coverage].every(([replica, count]) =>
      (other.coverage.get(replica) ?? 0) >= count
    );
  });
}

/**
 * True when the vault's rules removed `path`, by the newer files on this device that verify.
 */
async function supersededOne(path: string, look: (folder: string) => FolderLook) {
  const chunk = CHUNK_PATH.exec(path);
  if (chunk !== null) {
    const number = readChunkName(chunk[3] ?? "");
    // Another device's chunk is part of the older board a trimmed chunk is rebased from.
    if (await look(chunk[1] ?? "").protectsChunkOf(chunk[2] ?? "")) return false;
    return number !== undefined &&
      await chunkSuperseded(look(chunk[1] ?? ""), chunk[2] ?? "", number);
  }
  const seen = SEEN_PATH.exec(path);
  if (seen !== null) {
    const number = readSeenName(seen[3] ?? "");
    return number !== undefined && await look(seen[1] ?? "").newestSeen(seen[2] ?? "") > number;
  }
  const snapshot = SNAPSHOT_PATH.exec(path);
  if (snapshot !== null) {
    const folder = look(snapshot[1] ?? "");
    return !await folder.ownChunkTrimmed() && await snapshotSuperseded(folder, snapshot[2] ?? "");
  }
  const piece = HISTORY_PATH.exec(path);
  if (piece !== null) {
    const name = piece[2] ?? "";
    return (await look(piece[1] ?? "").pieces()).some((other) => other !== name);
  }
  return false;
}

/**
 * Of `paths`, those the vault's rules removed: each stood for by a newer file on this device that
 * opens and verifies. A path outside the vault path schema is never among them.
 */
export async function supersededHere(
  storage: VaultStorage,
  paths: readonly string[],
): Promise<string[]> {
  const looks = new Map<string, FolderLook>();
  const look = (folder: string) => {
    let found = looks.get(folder);
    if (found === undefined) {
      found = new FolderLook(storage, folder);
      looks.set(folder, found);
    }
    return found;
  };
  const vouched: string[] = [];
  for (const path of new Set(paths)) {
    if (await supersededOne(path, look)) vouched.push(path);
  }
  return vouched;
}

/**
 * What answers the sync worker's questions: the vault's storage, and this device's files never
 * sent (its chunks held below a plugin's floor, ADR-0408, in `HeldChunks`).
 */
export interface WardenParts {
  readonly storage: () => VaultStorage;
  readonly held: (uploads: readonly string[]) => Promise<readonly string[]>;
}

/**
 * The port end the vault worker answers on: a `MessagePort`, or a stand in for one in tests.
 */
export interface WardenServePort {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: WardenReply): void;
}

/**
 * Answers the sync worker's questions on `port`. A question that does not read is logged and
 * passed over, since it carries no id to answer; a failure while answering is answered as failed
 * in plain words that hold no vault text, and logged.
 */
export function serveWarden(port: WardenServePort, parts: WardenParts): void {
  port.onmessage = (event) => {
    const ask = check(WARDEN_ASK, event.data, "warden question");
    if (!ask.ok) {
      logFailure(
        new ArgumentError({
          message: "the sync worker asked a question that does not read",
          context: { field: ask.problem.path.slice(0, 80) },
        }),
      );
      return;
    }
    answer(ask.value, parts).then(
      (paths) => port.postMessage({ type: "warden.answer", id: ask.value.id, paths: [...paths] }),
      (error: unknown) => {
        logFailure(error);
        port.postMessage({
          type: "warden.failed",
          id: ask.value.id,
          reason: "the vault worker could not read the vault's files to answer",
        });
      },
    );
  };
}

function answer(ask: WardenAsk, parts: WardenParts): Promise<readonly string[]> {
  return ask.type === "warden.held"
    ? parts.held(ask.paths ?? [])
    : supersededHere(parts.storage(), ask.paths);
}

/**
 * The core's message that hands the vault worker its end of a sync's warden port, as the one port
 * it carries (ADR-0444).
 */
export const WARDEN_ATTACH = "vault.sync.warden";

/**
 * Takes the core's `vault.sync.warden` message: answers false for any other, and otherwise serves
 * the port it carries for the vault open and answers `vault.reply`, or refuses one with no port,
 * no id or no vault open by id.
 */
export function handleWardenAttach(
  vault: () => { readonly storage: VaultStorage; readonly held: HeldChunks },
  data: unknown,
  ports: readonly MessagePort[],
  post: (reply: unknown) => void,
): boolean {
  if (ownField(data, "type") !== WARDEN_ATTACH) return false;
  const id = ownField(data, "id");
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) {
    post(errorReply(null, "invalid_message", `${WARDEN_ATTACH}: id must be a whole number`));
    return true;
  }
  const port = ports[0];
  if (port === undefined || ports.length !== 1) {
    post(errorReply(id, "invalid_message", `${WARDEN_ATTACH}: carries exactly one port`));
    return true;
  }
  try {
    // The vault open answers every question asked on the port, held chunks included.
    const open = vault();
    serveWarden(port, { storage: () => open.storage, held: (paths) => heldAmong(open, paths) });
    post({ type: "vault.reply", id, value: null });
  } catch (error) {
    port.close();
    post(errorReply(id, "handler_failed", error instanceof Error ? error.message : "failed"));
  }
  return true;
}
