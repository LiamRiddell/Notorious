/**
 * @module
 * Making a new vault in its own worker (#1484, ADR-0404 §4). The core chooses the vault's id first,
 * so its keys (the vault's, when it is encrypted, and this device's) are kept under it before any
 * file is written, and its crash journal is named before its worker starts: the vault is made in
 * the one worker that then keeps it (ADR-0434 §19), which begins loading while the keys are read.
 */
import { join } from "@std/path";
import { VaultThread } from "./vaultThread.ts";
import { VaultSpawn } from "./vaultSpawn.ts";

/**
 * What a new vault is made with.
 */
export interface NewVault {
  readonly folder: string;
  readonly replica: string;
  /**
   * The 32 bytes this device's key for the vault is made from.
   */
  readonly device: Uint8Array;
  readonly id: string;
  /**
   * The vault's key when it is encrypted from its first file, or null.
   */
  readonly key: Uint8Array | null;
  /**
   * Where the app keeps crash journals, or undefined where it keeps none.
   */
  readonly journals: string | undefined;
}

/**
 * The crash journal folder of the vault `id` where the app keeps journals in `journals`, or null
 * where it keeps none.
 */
export function journalOf(journals: string | undefined, id: string): string | null {
  return journals === undefined ? null : join(journals, id);
}

/**
 * Makes the vault in the worker `spawn` begun for its folder and journal, which goes on to keep
 * it. A make that fails runs `undo` (an encrypted vault's key is taken back) and is refused as it
 * failed.
 */
export async function startNewVault(
  vault: NewVault,
  spawn: VaultSpawn = VaultSpawn.begin(vault.folder, journalOf(vault.journals, vault.id)),
  undo: () => Promise<void> = () => Promise.resolve(),
): Promise<VaultThread> {
  const { folder, replica, device, id, key, journals } = vault;
  try {
    return await VaultThread.start(
      folder,
      replica,
      device,
      true,
      journalOf(journals, id),
      key,
      id,
      spawn,
    );
  } catch (error) {
    await undo();
    throw error;
  }
}
