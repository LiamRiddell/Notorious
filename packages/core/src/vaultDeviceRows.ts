/**
 * @module
 * A vault's devices as its worker lists them (ADR-0404 §4), and the name the ledger gives each
 * device by the tag its peers carry, so a change in a board's history is shown as the device's
 * word: "added on <device>" (the security review's S3).
 */
import { writerTagText } from "@notorious/model";
import { boolean, type Infer, list, object, oneOf, text } from "@notorious/validation";

/**
 * The vault's devices, as the vault worker answers `vault.device.list`.
 */
export const DEVICE_ROWS = list(
  object({
    replica: text({ min: 26, max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }),
    name: text({ max: 100 }),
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
 * The name the ledger gives each admitted device, by the tag its peers carry (ten hex digits).
 * A device waiting to be admitted names nothing: no change it made counts.
 */
export function deviceNamesOf(rows: readonly DeviceRowView[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const row of rows) {
    if (row.role !== "waiting") names.set(writerTagText(row.replica), row.name);
  }
  return names;
}
