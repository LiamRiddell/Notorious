/**
 * @module
 * This device's part in the vault's plugin floors (ADR-0408 §1 and §4, as its addendum sets out).
 * Each time the core asks for the floors, before a board or a content document opens:
 *
 * 1. **The floor is raised first.** For every plugin whose data version this device's own ledger
 *    record runs above the vault's floor, and above 1, the device signs a floor decision at that
 *    version, so the floor is in the ledger before any of this device's steps of that plugin's
 *    data is saved.
 * 2. **Every floor read is acknowledged.** For every floor this device has not acknowledged at its
 *    version, it signs an acknowledgment naming its last chunk in each document, so the chunks it
 *    wrote before it knew the floor are a finite, named set.
 * 3. **The window is read from the ledger.** A floor's window is open while an admitted, unrevoked
 *    device has not acknowledged it; while it is open, steps expand only and plans write both
 *    shapes.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["vault.floors"] --> RAISE{"own record runs a plugin<br/>above its floor?"}
 *   RAISE -->|"yes"| FLOOR["sign floor decision"]
 *   RAISE -->|"no"| ACK
 *   FLOOR --> ACK{"a floor not acknowledged?"}
 *   ACK -->|"yes"| SIGN["sign acknowledgment<br/>with own last chunks"]
 *   ACK -->|"no"| WINDOW
 *   SIGN --> WINDOW["each floor's window:<br/>open while a device has not acknowledged"]
 * ```
 */
import { type StorageEntry, StorageMissingError, type VaultStorage } from "@notorious/storage";
import { chunkName, readChunkName } from "./files.ts";
import type { HeldChunks } from "./heldChunks.ts";
import type { Ledger } from "./ledger.ts";
import type { VaultTrust } from "./trust.ts";

/**
 * A plugin's floor that counts in the vault's ledger, and whether its window is open.
 */
export interface VaultFloorRow {
  readonly plugin: string;
  readonly version: number;
  /**
   * True while an admitted, unrevoked device has not acknowledged the floor (ADR-0408 §4).
   */
  readonly window: boolean;
}

/**
 * The most document folders whose chunks an acknowledgment names, as the ledger bounds them.
 */
const MAX_NAMED_FOLDERS = 100_000;

/**
 * A document's vault id, as the folders under `docs/` are named.
 */
const DOCUMENT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The highest version of `plugin`'s floor that `replica` has acknowledged, 0 for none.
 */
export function acknowledgedVersion(ledger: Ledger, replica: string, plugin: string): number {
  let highest = 0;
  for (const decision of ledger.decisions) {
    if (decision.kind !== "acknowledge" || decision.replica !== replica) continue;
    if (decision.plugin === plugin) highest = Math.max(highest, decision.version);
  }
  return highest;
}

/**
 * Whether the window of `plugin`'s floor at `version` is open: an admitted, unrevoked device has
 * not acknowledged it. No floor has no window.
 */
export function floorWindowOpen(ledger: Ledger, plugin: string, version: number): boolean {
  if (version === 0) return false;
  for (const device of ledger.devices.values()) {
    if (device.revoked !== null) continue;
    if (acknowledgedVersion(ledger, device.replica, plugin) < version) return true;
  }
  return false;
}

/**
 * The floors this device's own ledger record runs above the vault's floors, each at the version
 * it runs; a plugin at version 1 has no step to guard and raises none.
 */
export function floorsToRaise(
  ledger: Ledger,
  replica: string,
): { plugin: string; version: number }[] {
  const own = ledger.device(replica);
  if (own === undefined || own.revoked !== null) return [];
  return Object.entries(own.plugins)
    .filter(([plugin, version]) => version > 1 && version > ledger.floorOf(plugin))
    .map(([plugin, version]) => ({ plugin, version }));
}

/**
 * This device's last chunk in each document of the vault, by folder: the tree, the threads and
 * every document under `docs/`, as the files in its own replica folders say. A chunk held back from
 * sync never left the device, so counting stops before a document's first held chunk (ADR-0449 §3).
 */
export async function ownLastChunks(
  storage: VaultStorage,
  replica: string,
  held: ReadonlySet<string> = new Set(),
): Promise<Record<string, number>> {
  const folders = ["tree", "threads"];
  for (const entry of await listOrNone(storage, "docs")) {
    // Only a document's own folder, named by its vault id, as the ledger names a document.
    if (entry.isFolder && DOCUMENT_ID.test(entry.name)) folders.push(`docs/${entry.name}`);
  }
  const last: Record<string, number> = {};
  for (const folder of folders.slice(0, MAX_NAMED_FOLDERS)) {
    const own = `${folder}/changes/${replica}`;
    const numbers: number[] = [];
    for (const entry of await listOrNone(storage, own)) {
      const number = readChunkName(entry.name);
      if (number !== undefined) numbers.push(number);
    }
    numbers.sort((left, right) => left - right);
    let highest = 0;
    for (const number of numbers) {
      if (held.has(`${own}/${chunkName(number)}`)) break;
      highest = number;
    }
    if (highest > 0) last[folder] = highest;
  }
  return last;
}

/**
 * The entries of `folder`, none when it is not there.
 */
async function listOrNone(storage: VaultStorage, folder: string): Promise<readonly StorageEntry[]> {
  return await storage.list(folder).catch((error: unknown) => {
    if (error instanceof StorageMissingError) return [];
    throw error;
  });
}

/**
 * Raises the floors this device runs above the vault's, then acknowledges every floor it has not,
 * and answers each floor with its window (the steps above). The ledger is read again first when
 * its files changed, so a floor or an acknowledgment another device wrote counts.
 */
export async function settleFloors(
  trust: VaultTrust,
  held: HeldChunks | null = null,
): Promise<VaultFloorRow[]> {
  await trust.refresh();
  if (trust.admitted) {
    // Step 1: raise the floor of every plugin this device runs above the vault's.
    for (const raised of floorsToRaise(trust.ledger, trust.replica)) {
      await trust.decide({ kind: "floor", ...raised, document: "tree", at: [] });
    }
    // Step 2: acknowledge each floor not yet acknowledged, naming only the chunks that left the
    // device: a held chunk never did, so the count stops before it (ADR-0449 section 3).
    for (const floor of trust.ledger.floors.values()) {
      if (acknowledgedVersion(trust.ledger, trust.replica, floor.plugin) >= floor.version) continue;
      const lastChunks = await ownLastChunks(
        trust.storage,
        trust.replica,
        new Set(await held?.paths() ?? []),
      );
      await trust.decide({
        kind: "acknowledge",
        plugin: floor.plugin,
        version: floor.version,
        lastChunks,
      });
    }
  }
  // Step 3: answer each floor with its window, read from the ledger as it now stands.
  const ledger = trust.ledger;
  return [...ledger.floors.values()].map(({ plugin, version }) => ({
    plugin,
    version,
    window: floorWindowOpen(ledger, plugin, version),
  }));
}
