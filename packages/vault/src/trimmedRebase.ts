/**
 * @module
 * A device away past the retention and the grace gets its edits back (ADR-0491, #1752). Its own
 * chunks were built on history the vault's thinned snapshot no longer holds, so opening the
 * document names them `history_trimmed` and leaves them out. This device still holds the board as
 * it was (the sync warden never lets it drop an old snapshot or chunk while such a chunk waits,
 * `ownChunkTrimmed`), so the rebase opens that older board, takes the edits the trimmed chunks
 * hold as a copy of their own, applies them to the vault's current state under a fresh peer, and
 * writes one chunk that withdraws the trimmed numbers. Nothing is lost: the trimmed files stay
 * until that chunk is on disk, and a failure leaves them where they are for the next open.
 *
 * ```mermaid
 * flowchart TD
 *   OPEN["open the document"] --> TRIMMED{"own chunks named history_trimmed?"}
 *   TRIMMED -->|"no"| DONE["as opened"]
 *   TRIMMED -->|"yes"| OLD["open the board before the thinned snapshot"]
 *   OLD -->|"the old base is gone"| STAY["stays named, kept on disk"]
 *   OLD --> VIEW["a copy with only the trimmed edits"]
 *   VIEW --> REBASE["apply them to the vault's state, a fresh peer"]
 *   REBASE -->|"a text that cannot be placed, or nothing to write"| STAY
 *   REBASE --> WRITE["one chunk that withdraws the trimmed numbers"]
 *   WRITE --> REMOVE["remove the trimmed files"]
 *   REMOVE --> REOPEN["open the document again"]
 * ```
 */
import { freeInTurn } from "@notorious/model";
import { logFailure } from "@notorious/validation/errorReports";
import { DocumentStore } from "./document.ts";
import { chunkName, readChunkName } from "./files.ts";
import { outdatedPlugins } from "./heldPolicy.ts";
import { writeRebased } from "./heldRebase.ts";
import { trustOf, type VaultTrust } from "./trust.ts";
import { readSnapshots } from "./documentFiles.ts";

/**
 * The numbers of this device's own chunks `store` named `history_trimmed` when it opened, in order.
 */
export function trimmedNumbers(store: DocumentStore): number[] {
  const own = `${store.folder}/changes/${store.replica}/`;
  const numbers: number[] = [];
  for (const file of store.skipped) {
    if (file.problem !== "history_trimmed" || !file.path.startsWith(own)) continue;
    const number = readChunkName(file.path.slice(own.length));
    if (number !== undefined) numbers.push(number);
  }
  return numbers.sort((left, right) => left - right);
}

/**
 * The paths of the thinned snapshots of a document folder.
 */
async function thinnedSnapshots(store: DocumentStore): Promise<Set<string>> {
  const snapshots = await readSnapshots(store.storage, store.folder, null);
  return new Set(
    snapshots.filter((snapshot) => snapshot.thinned)
      .map((snapshot) => `${store.folder}/snapshots/${snapshot.name}`),
  );
}

/**
 * Rebases the trimmed chunks `numbers` of `store`, a document opened with the thinned snapshot:
 * the board is opened again without that snapshot, which holds what the chunks were built on, and
 * the edits are applied to `store`'s state and saved as one chunk that withdraws them. Returns
 * false when it wrote nothing and the chunks stay as they are.
 */
async function rebaseTrimmed(
  store: DocumentStore,
  trust: VaultTrust,
  numbers: readonly number[],
): Promise<boolean> {
  const kind = store.manifest.kind;
  if (kind !== "board" && kind !== "content") return false;
  const thinned = await thinnedSnapshots(store);
  if (thinned.size === 0) return false;
  const old = await DocumentStore.open(
    store.storage,
    store.folder,
    store.replica,
    undefined,
    thinned,
  );
  try {
    // The old base is gone (an older build removed it): the chunks stay named, kept on disk.
    if (trimmedNumbers(old).length > 0) return false;
    const context = {
      storage: store.storage,
      trust,
      outdated: outdatedPlugins(trust.ledger, trust.replica),
    };
    if (!await writeRebased(context, old, store, numbers)) return false;
  } finally {
    freeInTurn(old.document);
  }
  // The withdrawing chunk is on disk: the trimmed files go, and peers vouch for their removal.
  for (const number of numbers) {
    await store.storage.remove(`${store.folder}/changes/${store.replica}/${chunkName(number)}`);
  }
  return true;
}

/**
 * Rebases this device's chunks that a thinned snapshot left out, when `store` names any, and
 * returns the document opened again with their edits in it. A document that names none, a vault
 * opened without this device's key, and a rebase that cannot be done now all return `store`
 * untouched; a failure is logged and leaves the chunks where they are.
 */
export async function settleTrimmedChunks(store: DocumentStore): Promise<DocumentStore> {
  const trust = trustOf(store.storage);
  if (trust === null || trust.replica !== store.replica) return store;
  const numbers = trimmedNumbers(store);
  if (numbers.length === 0) return store;
  try {
    if (!await rebaseTrimmed(store, trust, numbers)) return store;
  } catch (error) {
    logFailure(error);
    return store;
  }
  const settled = await DocumentStore.open(store.storage, store.folder, store.replica);
  freeInTurn(store.document);
  return settled;
}
