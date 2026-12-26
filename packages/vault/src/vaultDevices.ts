/**
 * @module
 * The vault's devices as the person manages them (ADR-0404 §4): the devices its ledger admits, those
 * waiting for an owner, and an owner's admission and revocation of one. Each answer is the devices
 * as they now are.
 */
import type { VaultStorage } from "@notorious/storage";
import type { DocumentStore } from "./document.ts";
import { RecordError } from "./ledgerRecords.ts";
import type { HeldChunks } from "./heldChunks.ts";
import { settleFloors, type VaultFloorRow } from "./floorDecisions.ts";
import { rebaseHeldDocuments } from "./heldRebase.ts";
import { trustOf, UNNAMED_DEVICE, type VaultTrust } from "./trust.ts";

/**
 * A device as the vault's ledger lists it to the person (S-SETTINGS, Vault, Devices). `name` is
 * null for a device that was given none, and `thisDevice` marks the one the vault is open on.
 */
export interface DeviceRow {
  readonly replica: string;
  readonly name: string | null;
  readonly role: "owner" | "member" | "waiting";
  readonly revoked: boolean;
  readonly thisDevice: boolean;
}

/**
 * The vault's devices: those the ledger admits, then those waiting for an owner. A vault opened
 * without this device's key (the tests) lists none.
 */
export function deviceRows(storage: VaultStorage, replica: string): DeviceRow[] {
  const trust = trustOf(storage);
  if (trust === null) return [];
  const ledger = trust.ledger;
  const admitted: DeviceRow[] = [...ledger.devices.values()].map((device) => ({
    replica: device.replica,
    name: givenName(device.name),
    role: device.role,
    revoked: device.revoked !== null,
    thisDevice: device.replica === replica,
  }));
  const waiting: DeviceRow[] = ledger.waiting.map((device) => ({
    replica: device.replica,
    name: givenName(device.name),
    role: "waiting",
    revoked: false,
    thisDevice: device.replica === replica,
  }));
  return [...admitted, ...waiting];
}

/**
 * The name a device was given, or null when its record holds none or only the words every device
 * without a name signs.
 */
function givenName(name: string | null): string | null {
  return name === UNNAMED_DEVICE ? null : name;
}

/**
 * The plugin floors that count in the vault's ledger, each with its window, after this device has
 * raised the floors it runs above and acknowledged every floor it read (`settleFloors`, ADR-0408).
 * A vault opened without this device's key (the tests) has none.
 */
export async function vaultFloors(
  storage: VaultStorage,
  held: HeldChunks | null = null,
): Promise<VaultFloorRow[]> {
  const trust = trustOf(storage);
  if (trust === null) return [];
  const rows = await settleFloors(trust, held);
  // A plugin this build now runs at its floor takes back the edits held for it (ADR-0449 section 4).
  if (held !== null) await rebaseHeldDocuments(storage, held);
  return rows;
}

/**
 * Gives a device that opened the vault its role, a member or an owner: an owner's signed decision.
 * A device joins as a member by itself (ADR-0666), so this is how one becomes an owner.
 */
export async function admitDevice(
  storage: VaultStorage,
  device: string,
  role: "owner" | "member",
): Promise<void> {
  const trust = trustOrRefuse(storage);
  await trust.refresh();
  const known = trust.ledger.device(device) ??
    trust.ledger.waiting.find((row) => row.replica === device);
  if (known === undefined) {
    throw new RecordError("not_allowed", "no device of that id has opened this vault");
  }
  await trust.admit(device, known.key, role);
}

/**
 * Revokes a device, naming its last chunk this device accepted in each of `stores` (the tree and
 * the loaded boards), so its earlier work stays.
 */
export async function revokeDevice(
  storage: VaultStorage,
  device: string,
  stores: readonly DocumentStore[],
): Promise<void> {
  const lastChunks: Record<string, number> = {};
  for (const store of stores) {
    const last = store.coverage().get(device);
    if (last !== undefined) lastChunks[store.folder] = last;
  }
  await trustOrRefuse(storage).revoke(device, lastChunks);
}

/**
 * The trust `storage` carries, or a refusal for a vault opened without this device's key.
 */
function trustOrRefuse(storage: VaultStorage): VaultTrust {
  const trust = trustOf(storage);
  if (trust === null) {
    throw new RecordError("not_allowed", "this vault was opened without a device");
  }
  return trust;
}
