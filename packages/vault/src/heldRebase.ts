/**
 * @module
 * Held edits rebased after the update (ADR-0449 §4, ADR-0408 §3). A chunk the device held back
 * because its plugin ran below the vault's floor never left the device. Once this build runs the
 * plugin at the floor, each held content document is rebased: the copy with only its held edits
 * and the vault's current state go through `rebaseHeld`, the result is written as a new chunk
 * whose signed header withdraws the held chunk numbers, and only then are the held files removed
 * and released from the held list. Quitting at any point leaves the held files in place, and the
 * next call finds the chunk written and finishes the release.
 *
 * ```mermaid
 * flowchart TD
 *   LIST["the held list, by document"] --> DONE{"a later chunk already withdraws them?"}
 *   DONE -->|"yes"| FINISH["remove the held files, release the list"]
 *   DONE -->|"no"| PLUGIN{"a content document whose plugin runs at the floor?"}
 *   PLUGIN -->|"no"| KEEP["stays held"]
 *   PLUGIN -->|"yes"| VIEW["the copy with only the held edits"]
 *   VIEW --> REBASE["rebaseHeld onto the vault's state, a fresh peer of this replica"]
 *   REBASE -->|"a conflict, or nothing to write"| KEEP
 *   REBASE -->|"edits"| WRITE["one chunk that withdraws the held numbers"]
 *   WRITE --> FINISH
 * ```
 *
 * A board is rebased the same way through `rebaseBoardEdits` (its block kinds declare no steps),
 * and a document whose rebase offers a text as a conflict copy stays held, since no place for the
 * copy exists yet (#2450). Holding never loses an edit.
 */
import {
  Board,
  contentTypeOf,
  type CrdtDocument,
  heldViewOf,
  pluginOfKind,
  rebaseBoardEdits,
  rebaseHeld,
} from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import { logFailure } from "@notorious/validation/errorReports";
import { DocumentStore } from "./document.ts";
import { listChunkNumbers, readCheckedChunk } from "./documentFiles.ts";
import { readChunkName, VaultFileError } from "./files.ts";
import { floorWindowOpen } from "./floorDecisions.ts";
import type { HeldChunks } from "./heldChunks.ts";
import { documentFolderOf, outdatedPlugins } from "./heldPolicy.ts";
import { trustOf, type VaultTrust } from "./trust.ts";

/**
 * What a rebase of one document works with: the vault, this device's trust and the plugins this
 * build still runs below the vault's floor. A chunk trimmed away (ADR-0491) is rebased with these
 * alone.
 */
export interface RebaseParts {
  readonly storage: VaultStorage;
  readonly trust: VaultTrust;
  readonly outdated: ReadonlySet<string>;
}

/**
 * What one pass of rebasing held edits works with.
 */
interface RebaseContext extends RebaseParts {
  readonly held: HeldChunks;
}

/**
 * The held chunk numbers of `paths`, in order.
 */
function numbersOf(paths: readonly string[]): number[] {
  const numbers: number[] = [];
  for (const path of paths) {
    const number = readChunkName(path.split("/").at(-1) ?? "");
    if (number !== undefined) numbers.push(number);
  }
  return numbers.sort((left, right) => left - right);
}

/**
 * Whether a chunk of this device's own folder, written after the held ones, withdraws every one of
 * `numbers`: the rebase's chunk reached the disk and only the release is left.
 */
async function allWithdrawn(
  context: RebaseContext,
  folder: string,
  numbers: readonly number[],
): Promise<boolean> {
  const { storage, trust } = context;
  const first = numbers[0] ?? 0;
  const withdrawn = new Set<number>();
  for (const number of await listChunkNumbers(storage, folder, trust.replica)) {
    if (number <= first || numbers.includes(number)) continue;
    const chunk = await readCheckedChunk(storage, trust, folder, trust.replica, number)
      .catch((error: unknown) => {
        if (error instanceof VaultFileError) return null;
        throw error;
      });
    for (const each of chunk?.withdrawn ?? []) withdrawn.add(each);
  }
  return numbers.every((number) => withdrawn.has(number));
}

/**
 * Removes the held files, which never left the device, then lets them go from the held list. The
 * files go first, so a quit between the two leaves a list entry for a file that is gone, which the
 * next call clears.
 */
async function finish(context: RebaseContext, paths: readonly string[]): Promise<void> {
  for (const path of paths) await context.storage.remove(path);
  await context.held.release(paths);
}

/**
 * The bytes of the held chunks `numbers`, in order.
 */
async function heldUpdates(
  context: RebaseParts,
  folder: string,
  numbers: readonly number[],
): Promise<Uint8Array[]> {
  const { storage, trust } = context;
  const updates: Uint8Array[] = [];
  for (const number of numbers) {
    updates.push((await readCheckedChunk(storage, trust, folder, trust.replica, number)).bytes);
  }
  return updates;
}

/**
 * The copy of `full` with only the held edits, taken through the content type's steps onto the
 * vault's state in `base`, or null when it cannot be done now: a type no plugin registers or whose
 * plugin is still below its floor, a copy that cannot be cut, a text the vault changed (a conflict
 * copy, which nothing places yet), or no change to write.
 */
async function rebasedContent(
  context: RebaseParts,
  full: DocumentStore,
  base: DocumentStore,
  numbers: readonly number[],
): Promise<CrdtDocument | null> {
  const { trust, outdated } = context;
  const joined = contentTypeOf(full.manifest.type ?? "");
  if (joined === undefined || outdated.has(joined.owner)) return null;
  // The copy with only the held edits: refused (null) when it cannot be cut so it holds every own change.
  const view = heldViewOf(
    full.document,
    await heldUpdates(context, full.folder, numbers),
    trust.replica,
  );
  if (view === null) return null;
  // The contract shape applies once the floor's window has closed in the ledger; the expand alone before.
  const floor = trust.ledger.floors.get(joined.owner);
  const contract = floor !== undefined &&
    !floorWindowOpen(trust.ledger, joined.owner, floor.version);
  const rebased = rebaseHeld(
    view.held,
    view.base,
    base.document.exportSnapshot(),
    joined.part,
    trust.ledger.device(trust.replica)?.plugins[joined.owner] ?? 1,
    contract,
    trust.replica,
  );
  return rebased.conflicts.length > 0 || rebased.edits === 0 ? null : rebased.document;
}

/**
 * The copy of `full` with only the held edits applied to the vault's state in `base`, or null when
 * it cannot be done now: a block of a plugin still below its floor is on the board, the copy cannot
 * be cut, a text that cannot be placed as a conflict copy, a diff the vault's state refuses, or no
 * change to write. A board's block kinds declare no steps, so the held edits
 * are applied as they were made.
 */
async function rebasedBoard(
  context: RebaseParts,
  full: DocumentStore,
  base: DocumentStore,
  numbers: readonly number[],
): Promise<CrdtDocument | null> {
  const { trust, outdated } = context;
  for (const block of Board.open(full.document).blocks().values()) {
    const owner = pluginOfKind(block.kind);
    if (owner !== undefined && outdated.has(owner)) return null;
  }
  const view = heldViewOf(
    full.document,
    await heldUpdates(context, full.folder, numbers),
    trust.replica,
  );
  if (view === null) return null;
  const rebased = rebaseBoardEdits(
    view.held,
    view.base,
    base.document.exportSnapshot(),
    trust.replica,
  );
  // Texts the vault changed come across as conflict copies; one that cannot be placed stays held.
  return rebased === null || rebased.conflicts.length > 0 ||
      rebased.applied + rebased.copies.length === 0
    ? null
    : rebased.document;
}

/**
 * Rebases the copy of `full` that holds only the held edits onto `base`, the document read without
 * them, and writes the result as one chunk that withdraws `numbers`. Returns false when it wrote
 * nothing and the edits stay held.
 */
export async function writeRebased(
  context: RebaseParts,
  full: DocumentStore,
  base: DocumentStore,
  numbers: readonly number[],
): Promise<boolean> {
  const rebased = full.manifest.kind === "content"
    ? await rebasedContent(context, full, base, numbers)
    : await rebasedBoard(context, full, base, numbers);
  if (rebased === null) return false;
  // One ordinary save writes the next chunk, whose signed header withdraws the held numbers.
  base.document.import(rebased.exportSince(base.document.version()));
  base.withdraw(numbers);
  await base.save();
  return true;
}

/**
 * Rebases one held document, or leaves it held.
 */
async function rebaseDocument(
  context: RebaseContext,
  folder: string,
  paths: readonly string[],
): Promise<void> {
  const numbers = numbersOf(paths);
  if (numbers.length === 0) return;
  if (!await allWithdrawn(context, folder, numbers)) {
    const { storage, trust } = context;
    const full = await DocumentStore.open(storage, folder, trust.replica);
    if (full.manifest.kind !== "content" && full.manifest.kind !== "board") return;
    const without = new Set(paths);
    const base = await DocumentStore.open(storage, folder, trust.replica, undefined, without);
    if (!await writeRebased(context, full, base, numbers)) return;
  }
  await finish(context, paths);
}

/**
 * Rebases every held content document whose plugin this build now runs at the floor, best effort:
 * a document that cannot be rebased stays held, and its failure is logged. A vault opened without
 * this device's key holds nothing.
 */
export async function rebaseHeldDocuments(storage: VaultStorage, held: HeldChunks): Promise<void> {
  const trust = trustOf(storage);
  if (trust === null) return;
  const byFolder = new Map<string, string[]>();
  for (const path of await held.paths()) {
    const folder = documentFolderOf(path);
    if (folder.startsWith("docs/")) byFolder.set(folder, [...byFolder.get(folder) ?? [], path]);
  }
  if (byFolder.size === 0) return;
  const context = { storage, trust, held, outdated: outdatedPlugins(trust.ledger, trust.replica) };
  for (const [folder, paths] of byFolder) {
    try {
      await rebaseDocument(context, folder, paths.sort());
    } catch (error) {
      logFailure(error);
    }
  }
}
