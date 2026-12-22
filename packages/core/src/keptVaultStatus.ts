/**
 * @module
 * A recent vault's status as the app state keeps it (#2044 follow-up): with the vault format the
 * build judged it by, so a status an earlier build kept is never shown after an update.
 */
import { FORMAT_VERSIONS } from "@notorious/protocol";
import type { VaultStatus } from "./vaultStatus.ts";

/**
 * Every status a recent vault's row may show.
 */
const VAULT_STATUSES: readonly VaultStatus[] = ["missing", "newer", "older", "damaged", "locked"];

/**
 * A recent vault's status as the app state keeps it: with the vault format this build reads, so a
 * status an earlier build judged by another format is never shown after an update.
 */
export function keptStatus(status: VaultStatus): string {
  return `${status}@${FORMAT_VERSIONS.vault}`;
}

/**
 * The status a recent vault's row shows from what the app state keeps, or null: a status kept by
 * an earlier build (with no format, or another), or anything else, is not believed, and the row
 * shows none until the vault is tried again. An earlier build called a vault of an older format
 * damaged; this build calls it older, so its old word is dropped (#2044).
 */
export function readKeptStatus(kept: unknown): VaultStatus | null {
  if (typeof kept !== "string") return null;
  const [name, format, ...rest] = kept.split("@");
  if (rest.length > 0 || format !== String(FORMAT_VERSIONS.vault)) return null;
  return VAULT_STATUSES.find((status) => status === name) ?? null;
}
