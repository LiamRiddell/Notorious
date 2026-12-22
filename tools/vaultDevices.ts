/**
 * @module
 * For tests that play another device on a vault the core opened (ADR-0404 §4): the core's own
 * identity read back from its app state, and a second device admitted by it, so the test writes
 * signed chunks the core accepts, as a sync provider would deliver them.
 */
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { InvalidOperationError } from "@notorious/validation/errors";
import { join } from "@std/path";
import {
  type AppState,
  createVault,
  type DeviceIdentity,
  newId,
  type OpenVault,
  openVault,
  trustOf,
  type VaultStorage,
} from "@notorious/vault";

/**
 * The core's device for the vault in `folder`, from the app state the test gave it (a core with
 * no key store keeps its device keys there).
 */
export async function coreDevice(appState: AppState, folder: string): Promise<DeviceIdentity> {
  const manifest = JSON.parse(await Deno.readTextFile(join(folder, "notorious.json")));
  const replica = await appState.getSetting("device.replica");
  const seed = await appState.getSetting(`device.key.v${manifest.id}`);
  if (typeof replica !== "string" || typeof seed !== "string") {
    throw new InvalidOperationError({ message: "the core keeps no device for this vault" });
  }
  return { replica, seed: decodeBase64(seed), name: "This device" };
}

/**
 * Opens the vault in `folder` as `device`, admitted as a member by `owner`. Answers its storage,
 * over which every document it opens writes as `device`.
 */
export async function admittedDevice(
  folder: string,
  owner: DeviceIdentity,
  device: DeviceIdentity,
): Promise<VaultStorage> {
  const { storage } = await openVault(folder, null, device);
  const ownerStorage = (await openVault(folder, null, owner)).storage;
  const ownerTrust = trustOf(ownerStorage);
  const known = ownerTrust?.ledger.device(device.replica);
  if (ownerTrust === null || known === undefined) {
    throw new InvalidOperationError({ message: "the device has not opened the vault" });
  }
  await ownerTrust.admit(device.replica, known.key, "member");
  await trustOf(storage)?.refresh();
  return storage;
}

/**
 * A device identity for a test, made from `fill` repeated.
 */
export function testDevice(replica: string, fill: number): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Test device ${fill}` };
}

/**
 * Makes a vault in `folder` as the device a core over `appState` is (its replica, and a key for
 * the vault kept in that app state where a core with no key store keeps it), so the core opens
 * it as its own; `key` makes it encrypted.
 */
export async function vaultForCore(
  appState: AppState,
  folder: string,
  key: Uint8Array | null = null,
): Promise<OpenVault> {
  const kept = await appState.getSetting("device.replica");
  const replica = typeof kept === "string" ? kept : newId();
  if (typeof kept !== "string") await appState.setSetting("device.replica", replica);
  const id = newId();
  const seed = crypto.getRandomValues(new Uint8Array(32));
  await appState.setSetting(`device.key.v${id}`, encodeBase64(seed));
  return await createVault(folder, new Date(), key, id, { replica, seed, name: "This device" });
}
