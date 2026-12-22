/**
 * @module
 * Where the rail's pinned tools and their order are kept (ADR-0465): in the open vault, so they
 * follow the person to every device that opens it, and on this device as the fallback for when
 * no vault is open (the launcher). The page keeps asking the core to keep and read the device
 * name `rail.layout` (ADR-0289); the core answers it from the vault when one is open.
 *
 * - Reading with a vault open: the vault's layout wins and is mirrored to the device. A vault
 *   with none (or a damaged one) takes the device's, once, so a person's existing rail is not
 *   lost. A vault of a later version, or opened read-only because a newer Notorious wrote it, is
 *   never written, and the device's list is used.
 * - Keeping with a vault open: the device keeps it, and the vault takes it unless it holds the
 *   same list already. A vault that refuses (moved, full disk) loses nothing: the device holds the
 *   list and the next change tries again.
 *
 * ```mermaid
 * flowchart LR
 *   READ["app.device.read"] --> HAS{"vault layout?"}
 *   HAS -->|"yes"| WIN["the vault's list is answered and mirrored to the device"]
 *   HAS -->|"none or damaged"| SEED["the device's list seeds the vault once"]
 *   HAS -->|"newer or read-only"| DEVICE["the device's list"]
 *   KEEP["app.device.keep"] --> BOTH["device keeps it; the vault takes it when it differs"]
 * ```
 */
import {
  type DeviceStateRead,
  RAIL_LAYOUT_ANSWER,
  RAIL_LAYOUT_VALUE,
  RAIL_LAYOUT_VERSION,
  railLayoutOfAnswer,
  type RailLayoutSetting,
  railLayoutValue,
} from "@notorious/protocol";
import { checkJson, object } from "@notorious/validation";
import type { AppState } from "@notorious/vault";
import { deviceStateOf } from "./deviceState.ts";
import { logFailure } from "./failureLog.ts";
import { readVaultAnswer } from "./vaultThread.ts";
import type { AssetMessage } from "./vaultAssetCalls.ts";

/**
 * The vault worker's answer to a change of the rail layout.
 */
const RAIL_LAYOUT_CHANGE = object({ railLayout: RAIL_LAYOUT_ANSWER });

/**
 * The device name the page keeps the layout under.
 */
export const RAIL_LAYOUT_NAME = "rail.layout";

/**
 * The part of a vault's thread the rail layout needs.
 */
export interface RailVault {
  readonly newer: boolean;
  railLayout: RailLayoutSetting;
  assetRequest(message: AssetMessage): Promise<unknown>;
}

/**
 * Sets the rail's pinned tools and their order in the vault and keeps the setting the worker
 * answers with. The worker refuses a list that does not read, and a vault holding a layout of a
 * later version.
 */
export async function setRailLayout(vault: RailVault, pinned: readonly string[]): Promise<void> {
  const value = await vault.assetRequest({ type: "vault.rail.layout.set", pinned: [...pinned] });
  const answer = readVaultAnswer(RAIL_LAYOUT_CHANGE, value, "rail layout");
  vault.railLayout = railLayoutOfAnswer(answer.railLayout);
}

/**
 * The pinned ids in a kept layout's text, or null when it is not a layout of the version this
 * build reads.
 */
export function pinnedOfText(text: string | undefined | null): readonly string[] | null {
  if (typeof text !== "string") return null;
  const read = checkJson(RAIL_LAYOUT_VALUE, text);
  return read.ok && read.value.version === RAIL_LAYOUT_VERSION ? read.value.pinned : null;
}

/**
 * Whether two lists hold the same ids in the same order.
 */
export function samePinned(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, at) => id === second[at]);
}

/**
 * Whether the vault may be written for the rail: not read-only and not holding a later version.
 */
function writable(vault: RailVault): boolean {
  return !vault.newer && vault.railLayout.state !== "newer";
}

/**
 * Writes `pinned` to the vault, logging a refusal; answers whether it was written.
 */
async function writeToVault(vault: RailVault, pinned: readonly string[]): Promise<boolean> {
  try {
    await setRailLayout(vault, pinned);
    return true;
  } catch (error) {
    // A vault moved while open, a full disk or a refusing worker: the device keeps the list.
    logFailure(error);
    return false;
  }
}

/**
 * The device state with the vault's layout in place of the device's, when the vault has one. A
 * vault with none takes the device's layout first. `mirror` keeps the vault's layout on the
 * device when it differs, so the launcher shows the same rail.
 */
export async function withVaultLayout(
  read: DeviceStateRead,
  vault: RailVault,
  mirror: (text: string) => Promise<unknown>,
): Promise<DeviceStateRead> {
  if (!writable(vault)) return read;
  const setting = vault.railLayout;
  if (setting.state === "layout") {
    const text = JSON.stringify(railLayoutValue(setting.pinned));
    if (!samePinned(pinnedOfText(read.values[RAIL_LAYOUT_NAME]) ?? [], setting.pinned)) {
      await mirror(text);
    }
    return { values: { ...read.values, [RAIL_LAYOUT_NAME]: text } };
  }
  const device = pinnedOfText(read.values[RAIL_LAYOUT_NAME]);
  if (device !== null) await writeToVault(vault, device);
  return read;
}

/**
 * Takes a layout the page kept into the vault, unless the vault holds it already, is read-only or
 * holds a later version. Answers whether the vault now holds it.
 */
export async function keepInVault(vault: RailVault, text: string): Promise<boolean> {
  const pinned = pinnedOfText(text);
  if (pinned === null || !writable(vault)) return false;
  const setting = vault.railLayout;
  if (setting.state === "layout" && samePinned(setting.pinned, pinned)) return true;
  return await writeToVault(vault, pinned);
}

/**
 * The device's chrome state with the open vault's rail layout in place of this device's, when a
 * vault is open (ADR-0465); `board` is the board whose comments begun are read too.
 */
export async function readDeviceWithVault(
  state: AppState,
  board: string | null,
  vault: RailVault | null,
): Promise<DeviceStateRead> {
  const device = deviceStateOf(state);
  const read = await device.read(board);
  if (vault === null) return read;
  return await withVaultLayout(read, vault, (text) => device.keep(RAIL_LAYOUT_NAME, null, text));
}

/**
 * Keeps one piece of the device's chrome state; the rail's layout goes to the open vault too, so
 * it follows the person (ADR-0465). Answers whether the device kept it, as `{ kept }`.
 */
export async function keepDeviceWithVault(
  state: AppState,
  key: string,
  board: string | null,
  value: string,
  vault: RailVault | null,
): Promise<{ readonly kept: boolean }> {
  const kept = await deviceStateOf(state).keep(key, board, value);
  if (kept && key === RAIL_LAYOUT_NAME && vault !== null) await keepInVault(vault, value);
  return { kept };
}

/**
 * A vault just opened with no rail layout takes this device's, once, so a person's rail is not
 * lost. Nothing here fails the vault's opening.
 */
export async function seedRailLayout(state: AppState, vault: RailVault): Promise<void> {
  try {
    await withVaultLayout(await deviceStateOf(state).read(null), vault, () => Promise.resolve());
  } catch (error) {
    // The rail is a convenience; a refusing disk or worker never fails the vault's open.
    logFailure(error);
  }
}

/**
 * The pinned ids the vault keeps, or null when it keeps none that reads, as the app's state
 * carries them.
 */
export function railPinned(setting: RailLayoutSetting): readonly string[] | null {
  return setting.state === "layout" ? setting.pinned : null;
}
