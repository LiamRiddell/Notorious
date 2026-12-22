/**
 * @module
 * The two ways a vault worker starts a vault's files: a new vault, whose first files are written
 * side by side with its manifest last (ADR-0502), and one that exists, opened and its tree read.
 */
import type { DeviceIdentity } from "./trust.ts";
import { createTree, openTree } from "./boards.ts";
import { createVaultAlongside, type NewVaultOptions, type OpenVault, openVault } from "./vault.ts";

/**
 * A vault's files and its tree.
 */
export interface StartedVault {
  readonly opened: OpenVault;
  readonly tree: Awaited<ReturnType<typeof openTree>>;
}

/**
 * Makes a new vault in `folder` and its tree: this device's record, the tree's `doc.json` and its
 * first chunk are written together, and the manifest last, so a failure or a crash leaves no
 * folder that opens (ADR-0502).
 */
export async function createVaultWithTree(
  folder: string,
  key: Uint8Array | null,
  id: string | null,
  device: DeviceIdentity | null,
  replica: string,
  options: NewVaultOptions = {},
): Promise<StartedVault> {
  const { vault, made } = await createVaultAlongside(
    folder,
    new Date(),
    key,
    id,
    device,
    (storage) => createTree(storage, replica),
    options,
  );
  return { opened: vault, tree: made };
}

/**
 * Opens the vault in `folder` and reads its tree.
 */
export async function openVaultWithTree(
  folder: string,
  key: Uint8Array | null,
  device: DeviceIdentity | null,
  replica: string,
): Promise<StartedVault> {
  const opened = await openVault(folder, key, device);
  return { opened, tree: await openTree(opened.storage, replica) };
}
