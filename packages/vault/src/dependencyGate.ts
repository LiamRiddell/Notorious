/**
 * @module
 * The dependency gate for a board's changes from other devices (ADR-0444 addendum, #1680 part c).
 * A command that writes a board and the documents it points at (a pointed block and its content,
 * ADR-0404 §5) commits each half with a group link that names the other documents' versions it
 * was made against (`deps`, protocol/documentGroup.ts). A sync brings the files in any order, so
 * a board's change can arrive before the content it points at, and a block would open without its
 * content. Opening a board therefore holds a change from another device until every document its
 * link names holds the version named, and takes it in on the first open after that.
 *
 * The links sit in commit messages, which Loro cannot read from the bytes of an update, so the
 * gate reads them in a detached copy of the document (`incomingChanges`, which keeps history only
 * and builds no state) and applies nothing itself. A chunk is held when any change in it names a
 * missing version, and so is every later chunk of its replica, which builds on it. A chunk from
 * another replica that builds on a held change waits in the document without being applied, as any
 * change does that lacks what it builds on. This device's own chunks are never held: it wrote them
 * with the versions present. A link that does not read (a hostile file) names nothing.
 */
import {
  type CrdtDocument,
  CrdtError,
  holdsFrontiers,
  type IncomingChange,
  incomingChanges,
  type UpdateSpan,
  updateSpans,
} from "@notorious/model";
import { type GroupDep, readGroupLink } from "@notorious/protocol/documentGroup";
import { hasFile, type VaultStorage } from "@notorious/storage";
import { type ChunkBlob, holds, readDocumentHistory } from "./documentFiles.ts";
import { chunkName } from "./files.ts";

/**
 * A chunk or a snapshot held back, and the document whose version it waits for.
 */
export interface WaitingChunk {
  /**
   * The chunk's or the snapshot's path in the vault.
   */
  readonly path: string;
  /**
   * The document the file's links name a version of that is not here yet.
   */
  readonly document: string;
}

/**
 * What the gate decided: the chunks that may be imported, and the ones held.
 */
export interface GatedChunks {
  readonly admitted: ChunkBlob[];
  readonly waiting: WaitingChunk[];
}

/**
 * The most versions remembered as present for one storage. A version once present stays present,
 * since documents only grow; the bound keeps a hostile stream of links from growing the memory.
 */
export const MAX_PRESENT_VERSIONS = 4_096;

const PRESENT = new WeakMap<VaultStorage, Set<string>>();

/**
 * The versions found present on `storage`, by document and frontiers.
 */
function presentOn(storage: VaultStorage): Set<string> {
  const known = PRESENT.get(storage);
  if (known !== undefined) return known;
  const fresh = new Set<string>();
  PRESENT.set(storage, fresh);
  return fresh;
}

/**
 * Answers whether the documents a link names hold the versions it names, reading each document's
 * files at most once for a pass of the gate.
 */
export class DependencyReader {
  readonly #storage: VaultStorage;
  readonly #documents = new Map<string, Promise<CrdtDocument | null>>();

  constructor(storage: VaultStorage) {
    this.#storage = storage;
  }

  /**
   * True when `document` holds every one of `versions`, each a list of frontiers. The document's
   * files are read once for all of them and the copy is let go at once, so a pass over thousands
   * of documents never holds more than one.
   */
  async holdsAll(document: string, versions: readonly (readonly string[])[]): Promise<boolean> {
    try {
      for (const version of versions) {
        if (!await this.holds({ document, version: [...version] })) return false;
      }
      return true;
    } finally {
      await this.#release(document);
    }
  }

  /**
   * True when `dep`'s document is here (its `doc.json` is) and holds every frontier named. A
   * dependency named with no frontiers needs the document alone.
   */
  async holds(dep: GroupDep): Promise<boolean> {
    const key = `${dep.document}:${dep.version.join(",")}`;
    const present = presentOn(this.#storage);
    if (present.has(key)) return true;
    const document = await this.#documentOf(dep.document);
    if (document === null) return false;
    if (dep.version.length > 0 && !holdsFrontiers(document, dep.version)) return false;
    if (present.size >= MAX_PRESENT_VERSIONS) present.clear();
    present.add(key);
    return true;
  }

  /**
   * Frees every document read.
   */
  async free(): Promise<void> {
    const readings = [...this.#documents.values()];
    this.#documents.clear();
    for (const reading of await Promise.allSettled(readings)) {
      if (reading.status === "fulfilled") reading.value?.free();
    }
  }

  async #release(id: string): Promise<void> {
    const reading = this.#documents.get(id);
    this.#documents.delete(id);
    (await reading)?.free();
  }

  #documentOf(id: string): Promise<CrdtDocument | null> {
    const known = this.#documents.get(id);
    if (known !== undefined) return known;
    // A dependency's id passed the 26-character vault id pattern when its link was read.
    const folder = `docs/${id}`;
    const reading = hasFile(this.#storage, `${folder}/doc.json`).then((here) =>
      here ? readDocumentHistory(this.#storage, folder) : null
    );
    this.#documents.set(id, reading);
    return reading;
  }
}

/**
 * A change that names a version not here, and the document it waits for.
 */
interface BlockedChange extends UpdateSpan {
  readonly document: string;
}

/**
 * The changes among `changes` whose links name a version that is not here yet.
 */
async function blockedAmong(
  reader: DependencyReader,
  changes: readonly IncomingChange[],
): Promise<BlockedChange[]> {
  const blocked: BlockedChange[] = [];
  for (const change of changes) {
    for (const dep of readGroupLink(change.message)?.deps ?? []) {
      if (await reader.holds(dep)) continue;
      blocked.push({ peer: change.peer, from: change.from, to: change.to, document: dep.document });
      break;
    }
  }
  return blocked;
}

/**
 * The spans of a chunk's changes; a chunk that does not read has none, which the import that
 * follows refuses by name.
 */
export function spansOfChunk(chunk: ChunkBlob): UpdateSpan[] {
  try {
    return updateSpans(chunk.bytes);
  } catch (error) {
    // Only damage reads as no spans; any other failure goes on.
    if (error instanceof CrdtError) return [];
    throw error;
  }
}

/**
 * Whether a blocked change lies in a span of the chunk.
 */
export function overlaps(blocked: UpdateSpan, spans: readonly UpdateSpan[]): boolean {
  return spans.some((span) =>
    span.peer === blocked.peer && span.from < blocked.to && blocked.from < span.to
  );
}

/**
 * Splits `chunks` into the ones that may be imported into `document` and the ones held until the
 * documents their links name are here. Only a board's chunks from other replicas than `replica`
 * that the document does not hold already are looked at; every other chunk is admitted.
 */
export async function holdForDependencies(
  storage: VaultStorage,
  folder: string,
  replica: string,
  document: CrdtDocument,
  chunks: readonly ChunkBlob[],
): Promise<GatedChunks> {
  const foreign = chunks.filter((chunk) =>
    chunk.replica !== replica && !holds(document, chunk.bytes)
  );
  if (foreign.length === 0) return { admitted: [...chunks], waiting: [] };
  const reader = new DependencyReader(storage);
  try {
    const linked = incomingChanges(
      document,
      foreign.map((chunk) => chunk.bytes),
      (message) => message.includes('"deps"'),
    );
    const blocked = await blockedAmong(reader, linked);
    if (blocked.length === 0) return { admitted: [...chunks], waiting: [] };
    return split(folder, chunks, foreign, blocked);
  } finally {
    await reader.free();
  }
}

/**
 * Holds each foreign chunk that holds a blocked change, and every later chunk of its replica.
 */
function split(
  folder: string,
  chunks: readonly ChunkBlob[],
  foreign: readonly ChunkBlob[],
  blocked: readonly BlockedChange[],
): GatedChunks {
  const ordered = [...foreign].sort((left, right) =>
    (left.replica < right.replica ? -1 : left.replica > right.replica ? 1 : 0) ||
    left.number - right.number
  );
  const held = new Set<ChunkBlob>();
  const waitingOn = new Map<string, string>();
  const waiting: WaitingChunk[] = [];
  for (const chunk of ordered) {
    const spans = spansOfChunk(chunk);
    const hit = blocked.find((change) => overlaps(change, spans));
    const document = hit?.document ?? waitingOn.get(chunk.replica);
    if (document === undefined) continue;
    waitingOn.set(chunk.replica, document);
    held.add(chunk);
    waiting.push({
      path: `${folder}/changes/${chunk.replica}/${chunkName(chunk.number)}`,
      document,
    });
  }
  return { admitted: chunks.filter((chunk) => !held.has(chunk)), waiting };
}
