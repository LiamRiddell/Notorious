/**
 * @module
 * Which of this device's chunks are held back from sync (ADR-0449, ADR-0408 §3, ADR-0487). The sync
 * worker names the files it is about to upload, which are exactly the chunks not on the backend, and
 * the vault worker answers which of them are held: those already in the held list, and, in each
 * document, every own pending chunk from the first one that touches data of a plugin this build
 * runs below the vault's floor. The chunks before it are sent, in order, so the backend's numbers
 * stay contiguous. A chunk newly held is written to the held list at once, so it stays held after a
 * restart, after the floor changes and until the rebase releases it.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["warden.held: the files about to go"] --> OWN{"an own chunk not held yet?"}
 *   OWN -->|"no"| LIST["the held list as it is"]
 *   OWN -->|"yes"| FLOOR{"a plugin below its floor?"}
 *   FLOOR -->|"no"| LIST
 *   FLOOR -->|"yes"| FIRST{"an earlier chunk of its document is held?"}
 *   FIRST -->|"yes"| HOLD["held, and written to the list"]
 *   FIRST -->|"no"| TOUCH{"does the chunk write an outdated plugin's block?"}
 *   TOUCH -->|"yes"| HOLD
 *   TOUCH -->|"no"| SEND["sent"]
 * ```
 *
 * Every later chunk of a document is held with the first that touches the plugin, since one
 * device's chunks of a document are one lineage under one peer and a later chunk depends on the
 * earlier ones (ADR-0487). A chunk or a document that cannot be read to tell is held with every
 * later chunk, never sent, and the failure is logged.
 */
import { Board, chunkTouches, contentTypeOf, pluginOfKind } from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import { logFailure } from "@notorious/validation/errorReports";
import { DocumentStore } from "./document.ts";
import { readCheckedChunk } from "./documentFiles.ts";
import { readChunkName } from "./files.ts";
import type { HeldChunks } from "./heldChunks.ts";
import { heldPathProblem } from "./heldChunks.ts";
import type { Ledger } from "./ledger.ts";
import { trustOf } from "./trust.ts";

/**
 * The plugins this build runs below the vault's floor: each whose floor in the signed ledger is
 * above the data version this device's own record reports it runs. A plugin the record names no
 * version for runs at version 1.
 */
export function outdatedPlugins(ledger: Ledger, replica: string): ReadonlySet<string> {
  const own = ledger.device(replica);
  const outdated = new Set<string>();
  for (const [plugin, floor] of ledger.floors) {
    const installed = own !== undefined && Object.hasOwn(own.plugins, plugin)
      ? own.plugins[plugin] ?? 1
      : 1;
    if (floor.version > installed) outdated.add(plugin);
  }
  return outdated;
}

/**
 * The document folder a chunk path of this device belongs to (`docs/<id>`, `tree` or `threads`).
 */
export function documentFolderOf(path: string): string {
  const parts = path.split("/");
  return parts[0] === "docs" ? `docs/${parts[1]}` : String(parts[0]);
}

/**
 * A pending own chunk: its path and its number.
 */
interface Pending {
  readonly path: string;
  readonly number: number;
}

/**
 * The number of the first chunk of `chunks` (in order) that is held, or null when none is: for a
 * content document, the first when its type's plugin is outdated; for a board, the first that
 * writes a block of an outdated plugin, or one whose blocks cannot be named.
 */
export async function firstTouching(
  storage: VaultStorage,
  folder: string,
  replica: string,
  outdated: ReadonlySet<string>,
  chunks: readonly Pending[],
): Promise<number | null> {
  if (!folder.startsWith("docs/") || chunks.length === 0) return null;
  const store = await DocumentStore.open(storage, folder, replica);
  if (store.manifest.kind === "content") {
    const owner = contentTypeOf(store.manifest.type ?? "")?.owner;
    return owner !== undefined && outdated.has(owner) ? chunks[0]?.number ?? null : null;
  }
  const board = Board.open(store.document);
  const kinds = new Map<string, string>();
  for (const block of board.blocks().values()) kinds.set(block.id, block.kind);
  const trust = trustOf(storage);
  for (const chunk of chunks) {
    const bytes = (await readCheckedChunk(storage, trust, folder, replica, chunk.number)).bytes;
    const touches = chunkTouches(store.document, bytes);
    // A block that is gone has no kind to read, so the chunk cannot be shown to touch no plugin.
    const touching = touches.unplaced || [...touches.blocks].some((id) => {
      const kind = kinds.get(id);
      if (kind === undefined) return true;
      const owner = pluginOfKind(kind);
      return owner !== undefined && outdated.has(owner);
    });
    if (touching) return chunk.number;
  }
  return null;
}

/**
 * The number of a chunk's file, or undefined for a path that names none.
 */
function numberOf(path: string): number | undefined {
  return readChunkName(path.slice(path.lastIndexOf("/") + 1));
}

/**
 * Which of `paths`, the files the sync worker is about to upload, are held, with every chunk
 * already held: the held list plus, in each document, the own chunks among `paths` from the first
 * that touches an outdated plugin's data on (ADR-0487), which are added to the list. Anything that
 * is not a chunk of this device's own folder is passed over, so a hostile question holds back
 * nothing else. A vault opened without this device's key holds nothing new.
 */
export async function heldAmong(
  open: { readonly storage: VaultStorage; readonly held: HeldChunks },
  paths: readonly string[],
): Promise<readonly string[]> {
  const already = new Set(await open.held.paths());
  const trust = trustOf(open.storage);
  if (trust === null) return [...already];
  // A floor another device raised since the last look counts.
  await trust.refresh();
  const outdated = outdatedPlugins(trust.ledger, trust.replica);
  if (outdated.size === 0) return [...already];
  const byFolder = new Map<string, Pending[]>();
  for (const path of paths) {
    if (already.has(path) || heldPathProblem(path, trust.replica) !== null) continue;
    const number = numberOf(path);
    if (number === undefined) continue;
    const folder = documentFolderOf(path);
    byFolder.set(folder, [...byFolder.get(folder) ?? [], { path, number }]);
  }
  const added: string[] = [];
  for (const [folder, chunks] of byFolder) {
    chunks.sort((left, right) => left.number - right.number);
    const from = await heldFrom(open.storage, folder, trust.replica, outdated, chunks, already);
    added.push(
      ...chunks.filter((chunk) => from !== null && chunk.number >= from).map((chunk) => chunk.path),
    );
  }
  if (added.length > 0) await open.held.hold(added);
  return [...new Set([...already, ...added])].sort();
}

/**
 * The number from which the pending `chunks` of the document in `folder` are held, or null when
 * none is. Past a chunk of the document already held, every later chunk is; before it, the first
 * that touches an outdated plugin starts the hold. A document or a chunk that cannot be read to
 * tell, which is logged, holds from the first chunk it could not tell for.
 */
async function heldFrom(
  storage: VaultStorage,
  folder: string,
  replica: string,
  outdated: ReadonlySet<string>,
  chunks: readonly Pending[],
  already: ReadonlySet<string>,
): Promise<number | null> {
  const heldBefore = [...already]
    .filter((path) => documentFolderOf(path) === folder)
    .map((path) => numberOf(path) ?? Number.POSITIVE_INFINITY);
  const earliest = heldBefore.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...heldBefore);
  const unheld = chunks.filter((chunk) => chunk.number < earliest);
  try {
    const touching = await firstTouching(storage, folder, replica, outdated, unheld);
    return touching ?? (earliest === Number.POSITIVE_INFINITY ? null : earliest);
  } catch (error) {
    logFailure(error);
    return chunks[0]?.number ?? null;
  }
}
