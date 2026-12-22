/**
 * @module
 * The refusals of a sync pass that are about the two sides rather than one file (#1423): a backend
 * that holds another vault, a backend folder with files but no vault, and a vault folder that lost
 * its manifest. Each stops the pass before anything is copied, so two vaults are never mixed and
 * a damaged vault folder is never taken for an empty one.
 */
import { ConflictError } from "@notorious/validation/errors";

/**
 * Why a sync pass would not pair this device's vault with the backend.
 */
export type SyncVaultProblem =
  | "other_vault"
  | "backend_not_a_vault"
  | "device_not_a_vault"
  | "no_vault";

/**
 * The two sides are not one vault: the backend holds another vault, the backend's folder holds
 * files but no vault manifest, the vault folder here holds files but no manifest, or neither side
 * holds a vault at all.
 */
export class SyncVaultError extends ConflictError {
  readonly problem: SyncVaultProblem;

  constructor(problem: SyncVaultProblem, message: string) {
    super({ code: "sync.vault-refused", message, context: { problem } });
    this.name = "SyncVaultError";
    this.problem = problem;
  }
}
