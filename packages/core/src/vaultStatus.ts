/**
 * @module
 * How a vault that did not open, or a folder that cannot be used for one, is told to the person:
 * the status a recent vault's row shows, the words for each, the problems a chosen folder can have
 * and the state key its status is kept under (S-FOLDER-PICK, #1483, #1484, ADR-0170). The words
 * come first from "your files are safe", and say only what is true.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import type { VaultRecord } from "@notorious/vault";
import type { VaultRefusalProblem } from "./vaultRefusals.ts";

/**
 * Why a recent vault did not open the last time it was tried, as its row shows it.
 */
export type VaultStatus = "missing" | "newer" | "older" | "damaged" | "locked";

/**
 * A vault opened before, with what went wrong the last time it was tried, if anything.
 */
export type RecentVault = VaultRecord & { readonly status: VaultStatus | null };

/**
 * The status a vault worker's refusal gives a recent vault.
 */
export function statusOf(problem: VaultRefusalProblem): VaultStatus {
  if (problem === "missing_folder") return "missing";
  if (problem === "newer_format") return "newer";
  // A vault an earlier version made (vault format 3, ADR-0404 §1): its files are fine, and only
  // this version cannot read them, so it is never called damaged.
  if (problem === "older_format") return "older";
  // An encrypted vault whose key this device lacks or holds wrong is locked, not damaged (#1484).
  if (problem === "key_missing" || problem === "other_key") return "locked";
  return "damaged";
}

/**
 * What the person is told when a vault does not open for want of its key (#1483), or because it
 * is of a format before 3 or its manifest was changed (ADR-0404 �1), by the problem. Each says
 * first that the files are safe, and says only what is true: nothing was changed.
 */
export const KEY_MESSAGES: Readonly<Partial<Record<VaultRefusalProblem, string>>> = {
  key_missing: "Your files are safe and unchanged. This vault is encrypted, and this device does " +
    "not have its key. Copy the key from a device that opens it, then open the vault again.",
  other_key: "Your files are safe and unchanged. The key this device holds does not open this " +
    "vault. Copy the key from a device that opens it, then open the vault again.",
  key_unreachable: "Your files are safe and unchanged. This vault is encrypted, and Notorious " +
    "could not reach Windows Credential Manager, where its key is kept.",
  manifest_changed: "Your files are safe and unchanged. This vault's file was changed since it " +
    "was written, so Notorious won't open it.",
};

/**
 * What the person is told when a vault does not open, by its status.
 */
export const STATUS_MESSAGES: Readonly<Record<VaultStatus, string>> = {
  missing: "Can't find this folder. It may have moved: locate it, or remove it from the list",
  newer: "This vault needs a newer Notorious",
  older: "Your files are safe and unchanged. This vault was made by an earlier version of " +
    "Notorious, before every device signed its changes, and this version cannot open it. " +
    "Bring your boards over by exporting them as JSON Canvas from the earlier version and " +
    "importing them into a new vault here.",
  damaged: "This folder's vault file is damaged",
  locked: "This vault is encrypted, and this device has no key that opens it",
};

/**
 * Why a folder chosen for a vault cannot be used, so the page can draw what to do next
 * (S-FOLDER-PICK): not a vault (offer to make one), the wrong vault (Locate found another), a
 * folder the app cannot write to, one inside another vault, or one the person did not choose
 * in the system's own dialog when asked to confirm it (ADR-0170).
 */
export type FolderProblem =
  | "not_a_vault"
  | "wrong_vault"
  | "cant_write"
  | "cant_read"
  | "inside_vault"
  | "not_chosen";

/**
 * Every folder problem, for reading one back.
 */
export const FOLDER_PROBLEMS: readonly FolderProblem[] = [
  "not_a_vault",
  "wrong_vault",
  "cant_write",
  "cant_read",
  "inside_vault",
  "not_chosen",
];

/**
 * A folder refused for a vault, with its problem for the page and a line for the person: an
 * InvalidOperationError (`core.folder-refused`).
 */
export class FolderRefusal extends InvalidOperationError {
  readonly problem: FolderProblem;

  constructor(problem: FolderProblem, message: string) {
    super({ code: "core.folder-refused", message: message.slice(0, 500), context: { problem } });
    this.name = "FolderRefusal";
    this.problem = problem;
  }
}

/**
 * The app state key a recent vault's status is kept under.
 */
export function statusKey(vault: string): string {
  return `vaultStatus.v${vault.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}
