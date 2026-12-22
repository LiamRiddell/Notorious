/**
 * @module
 * The dependency gate for a board's snapshots from other devices (ADR-0444 addendum, #2254). A
 * snapshot holds the changes of the chunks it covers, and a change that writes a board and the
 * documents it points at carries a group link naming the versions of those documents it was made
 * against (`dependencyGate.ts`). A sync brings files in any order, so a snapshot can arrive before
 * the content its changes point at; imported whole it would open a pointed block with no content,
 * past the gate every chunk goes through. So a board's snapshot is imported only once every
 * document its links name holds the version named, and until then the board opens from the older
 * snapshot and the chunks, listed as waiting.
 *
 * A snapshot never changes (its name is the hash of its bytes), so what it needs is worked out
 * once: the links are read in a detached copy that keeps only history (`incomingChanges`), reduced
 * to the newest version of each document that is not already included in another, and the verdict
 * is kept (`snapshotVerdicts.ts`), so a later open takes a clear snapshot in without a look. The
 * links read are those of the changes the snapshot keeps. A thinned snapshot (ADR-0064) holds the
 * board older than its cut only as the state those changes made, with no messages, so what the cut
 * took away is not read here; every chunk that made it went through the chunk gate on the device
 * that wrote it.
 *
 * Each case that cannot be read is refused by name, never crashed on: a snapshot that holds more
 * links than the bound, or names more documents or more versions of one than the bounds, is listed
 * as `too_large` and left out, as a snapshot that does not read is.
 */
import { CrdtDocument, CrdtError, incomingChanges } from "@notorious/model";
import {
  GROUP_FRONTIER_PATTERN,
  type GroupDep,
  readGroupLink,
} from "@notorious/protocol/documentGroup";
import type { VaultStorage } from "@notorious/storage";
import { DependencyReader, type WaitingChunk } from "./dependencyGate.ts";
import type { ReadSnapshot, SkippedFile } from "./documentFiles.ts";
import { type SnapshotNeeds, verdictsOf } from "./snapshotVerdicts.ts";

/**
 * The most documents one snapshot's links may name. Each is looked at once, the first time the
 * snapshot is seen; a snapshot that names more is refused as `too_large`.
 */
export const MAX_SNAPSHOT_DOCUMENTS = 50_000;

/**
 * The most versions of one document a snapshot may need after the ones another includes are left
 * out: concurrent writers' last changes, a handful in any honest history.
 */
export const MAX_NEEDED_VERSIONS = 64;

/**
 * What the gate decided: the snapshots that may be imported, and the ones held.
 */
export interface GatedSnapshots {
  readonly admitted: ReadSnapshot[];
  readonly waiting: WaitingChunk[];
}

/**
 * A version a snapshot needs, with its frontiers read (null when they do not read).
 */
interface KeptVersion {
  readonly version: readonly string[];
  readonly read: Map<string, number> | null;
}

/**
 * A version's frontiers as the writers' newest counters, or null for a frontier that does not
 * read.
 */
function counters(version: readonly string[]): Map<string, number> | null {
  const found = new Map<string, number>();
  for (const frontier of version) {
    if (!GROUP_FRONTIER_PATTERN.test(frontier)) return null;
    const [counter = "", peer = ""] = frontier.split("@");
    found.set(peer, Math.max(found.get(peer) ?? -1, Number(counter)));
  }
  return found;
}

/**
 * True when a document that holds `big` also holds `small`: a writer's changes come in order and
 * a change builds on everything before it, so the newest counter of each writer in `small` is
 * reached by `big`'s.
 */
function includes(big: ReadonlyMap<string, number>, small: ReadonlyMap<string, number>): boolean {
  for (const [peer, counter] of small) {
    if ((big.get(peer) ?? -1) < counter) return false;
  }
  return true;
}

/**
 * Adds `version` to the versions `kept` of one document, which stay a list none of which another
 * includes. A version no one reads is kept as it is: it is never included in another, and the
 * document it waits for will not hold it.
 */
function keepNewest(kept: KeptVersion[], version: readonly string[]): void {
  const read = counters(version);
  if (read !== null) {
    if (kept.some((other) => other.read !== null && includes(other.read, read))) return;
    for (let index = kept.length - 1; index >= 0; index--) {
      const other = kept[index]?.read;
      if (other !== null && other !== undefined && includes(read, other)) kept.splice(index, 1);
    }
  } else if (kept.some((other) => other.read === null && other.version.join() === version.join())) {
    return;
  }
  kept.push({ version, read });
  if (kept.length > MAX_NEEDED_VERSIONS) {
    throw new CrdtError("too_large", `a snapshot needs more than ${MAX_NEEDED_VERSIONS} versions`);
  }
}

/**
 * What the changes `state` holds name: for each document, the versions it needs. Throws
 * `too_large` for a state with more links than `MAX_INCOMING_CHANGES`, or one that names more than
 * `MAX_SNAPSHOT_DOCUMENTS` documents or more than `MAX_NEEDED_VERSIONS` versions of one.
 */
export function neededBy(state: Uint8Array): SnapshotNeeds {
  const empty = CrdtDocument.create();
  try {
    const linked = incomingChanges(empty, [state], (message) => message.includes('"deps"'));
    const found = new Map<string, KeptVersion[]>();
    for (const change of linked) addNamed(found, readGroupLink(change.message)?.deps ?? []);
    return new Map(
      [...found].map(([document, kept]) => [document, kept.map((entry) => entry.version)]),
    );
  } finally {
    empty.free();
  }
}

/**
 * Adds the versions `deps` name to what a snapshot needs, `found`, by document.
 */
function addNamed(found: Map<string, KeptVersion[]>, deps: readonly GroupDep[]): void {
  for (const dep of deps) {
    const kept = found.get(dep.document) ?? [];
    keepNewest(kept, dep.version);
    found.set(dep.document, kept);
    if (found.size > MAX_SNAPSHOT_DOCUMENTS) {
      throw new CrdtError("too_large", `a snapshot names more than ${MAX_SNAPSHOT_DOCUMENTS}`);
    }
  }
}

/**
 * The first document of `needs` that does not hold the versions named, or null when every one
 * does.
 */
async function firstMissing(
  reader: DependencyReader,
  needs: SnapshotNeeds,
): Promise<string | null> {
  for (const [document, versions] of needs) {
    if (!await reader.holdsAll(document, versions)) return document;
  }
  return null;
}

/**
 * Splits `snapshots` (best first) into the ones that may be imported into a board and the ones
 * held until the documents their links name are here. A snapshot found clear before is admitted
 * without a look; one found clear now is recorded, so no later open reads it again. A snapshot
 * that cannot be judged (too many links, documents or versions) is added to `skipped` as
 * `too_large` and left out.
 */
export async function holdSnapshotsForDependencies(
  storage: VaultStorage,
  folder: string,
  snapshots: readonly ReadSnapshot[],
  skipped: SkippedFile[],
): Promise<GatedSnapshots> {
  const verdicts = verdictsOf(storage);
  const reader = new DependencyReader(storage);
  const admitted: ReadSnapshot[] = [];
  const waiting: WaitingChunk[] = [];
  try {
    for (const snapshot of snapshots) {
      const path = `${folder}/snapshots/${snapshot.name}`;
      // A snapshot found clear before is taken in without a look.
      if (await verdicts.isClear(snapshot.name)) {
        admitted.push(snapshot);
        continue;
      }
      // What it needs is read once; a snapshot over the bounds is listed and left out.
      const needs = verdicts.waitingNeeds(snapshot.name) ?? readNeeds(snapshot, path, skipped);
      if (needs === null) continue;
      const missing = await firstMissing(reader, needs);
      if (missing !== null) {
        // Held: its needs are kept in memory so a refresh does not read it again.
        verdicts.keepWaiting(snapshot.name, needs);
        waiting.push({ path, document: missing });
        continue;
      }
      await verdicts.clear(snapshot.name);
      admitted.push(snapshot);
    }
  } finally {
    await reader.free();
  }
  return { admitted, waiting };
}

/**
 * What a snapshot needs, or null (added to `skipped` as `too_large`) when it holds more than the
 * bounds allow.
 */
function readNeeds(
  snapshot: ReadSnapshot,
  path: string,
  skipped: SkippedFile[],
): SnapshotNeeds | null {
  try {
    return neededBy(snapshot.state);
  } catch (error) {
    // Only a bound crossed is a refusal here; any other failure goes on.
    if (!(error instanceof CrdtError) || error.problem !== "too_large") throw error;
    skipped.push({ path, problem: "too_large" });
    return null;
  }
}
