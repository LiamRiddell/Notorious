/**
 * @module
 * A vault's devices as its worker lists them (ADR-0404 §4), and which of them signed a change, by
 * the tag its peers carry, so a change in a board's history is shown as the device's word: "from
 * this device" or "from <device>" (the security review's S3).
 */
import { writerTagText } from "@notorious/model";
import { boolean, type Infer, list, nullable, object, oneOf, text } from "@notorious/validation";

/**
 * The vault's devices, as the vault worker answers `vault.device.list`.
 */
export const DEVICE_ROWS = list(
  object({
    replica: text({ min: 26, max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }),
    name: nullable(text({ max: 100 })),
    role: oneOf(["owner", "member", "waiting"]),
    revoked: boolean(),
    thisDevice: boolean(),
  }),
  { max: 1_000 },
);

/**
 * One of a vault's devices.
 */
export type DeviceRowView = Infer<typeof DEVICE_ROWS>[number];

/**
 * The device that signed a change, as the vault's ledger knows it: the name it was given, or null
 * for none, and whether it is the device this core runs on.
 */
export interface SigningDevice {
  readonly name: string | null;
  readonly thisDevice: boolean;
}

/**
 * Each admitted device by the tag its peers carry (ten hex digits), a revoked one included, since
 * its earlier changes stay. A device waiting to be admitted is left out: no change it made counts.
 */
export function signingDevicesOf(
  rows: readonly DeviceRowView[],
): ReadonlyMap<string, SigningDevice> {
  const devices = new Map<string, SigningDevice>();
  for (const { replica, role, name, thisDevice } of rows) {
    if (role !== "waiting") devices.set(writerTagText(replica), { name, thisDevice });
  }
  return devices;
}
