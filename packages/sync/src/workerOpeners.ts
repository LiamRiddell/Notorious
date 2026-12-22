/**
 * @module
 * How the sync worker reaches the disk and the backend (#1423): the vault folder and the record
 * folder through the local folder adapter, each fenced to its own folder, and the backend through
 * its adapter with its requests fenced to its host. This file and `backends.ts` are the only ones
 * of the sync worker that name an adapter; the rest reaches storage through the interface.
 */
import { StorageMissingError, type VaultStorage } from "@notorious/storage";
import { LocalFolderStorage } from "@notorious/storage-local";
import { openBackend } from "./backends.ts";
import type { SyncOpeners } from "./syncMessages.ts";

/**
 * Opens the record folder, making it with no folders inside when it is not there yet.
 */
async function openRecords(folder: string): Promise<VaultStorage> {
  try {
    return await LocalFolderStorage.open(folder);
  } catch (error) {
    if (!(error instanceof StorageMissingError)) throw error;
    return await LocalFolderStorage.make(folder, []);
  }
}

/**
 * The openers the sync worker runs with.
 */
export function workerOpeners(): SyncOpeners {
  return {
    openVault: (folder) => LocalFolderStorage.open(folder),
    openRecords,
    openBackend: (backend) => openBackend(backend),
  };
}
