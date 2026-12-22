/**
 * @module
 * The vault health a read-only story stands up with.
 */
import type { VaultHealth } from "../../packages/app/src/types.ts";

/**
 * The vault's health a read-only story's vault reason stands for.
 */
export function readOnlyHealth(
  reason: "vault_moved" | "folder_read_only",
): VaultHealth {
  const reach = reason === "vault_moved" ? "moved" : "denied";
  return { saveProblem: null, diskFull: false, skipped: [], reach };
}
