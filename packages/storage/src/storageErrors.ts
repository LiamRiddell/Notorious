/**
 * @module
 * The errors every storage adapter throws (#1422, ADR-0333), so the vault reads a failure the same
 * whichever backend raised it: a file that is not there, a create of one that is, a file past the
 * limit, the backend refusing or failing, and the fence refusing a path. Each extends the closest
 * standard class with a registered code (ADR-0321), and an adapter turns its backend's own errors
 * into these before they leave it.
 */
import {
  ConflictError,
  type ExpectedError,
  IOError,
  isExpected,
  LimitExceededError,
  NotFoundError,
  UnauthorizedError,
} from "@notorious/validation/errors";

/**
 * Why a file operation was refused by the fence.
 */
export type VaultFenceProblem =
  | "outside_vault"
  | "symlink"
  | "vault_moved"
  | "not_a_vault_folder"
  | "not_a_file"
  | "not_a_folder";

/**
 * A file operation the fence refused: a path whose real place is outside the vault, a link, a
 * vault that moved while open, a folder that is no vault, a folder where a file was asked for, or
 * a file standing where a folder is needed.
 */
export class VaultFenceError extends UnauthorizedError {
  readonly problem: VaultFenceProblem;

  constructor(
    problem: VaultFenceProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({ code: "vault.fenced", message, context: { problem }, cause: options.cause });
    this.name = "VaultFenceError";
    this.problem = problem;
  }
}

/**
 * A vault file the storage does not hold: never written, removed, or not yet synced here.
 */
export class StorageMissingError extends NotFoundError {
  /**
   * The vault path asked for.
   */
  readonly path: string;

  constructor(path: string, options: { readonly cause?: unknown } = {}) {
    super({
      code: "storage.missing",
      message: `${path} is not in the vault`,
      context: { what: "file" },
      cause: options.cause,
    });
    this.name = "StorageMissingError";
    this.path = path;
  }
}

/**
 * A create of a vault file that is already there. Vault files are written once and never
 * replaced, so this is how a second writer of the same name, or a create racing another, learns
 * it came second.
 */
export class StorageExistsError extends ConflictError {
  /**
   * The vault path that is already taken.
   */
  readonly path: string;

  constructor(path: string, options: { readonly cause?: unknown } = {}) {
    super({
      code: "storage.exists",
      message: `${path} is already in the vault; vault files are never replaced`,
      cause: options.cause,
    });
    this.name = "StorageExistsError";
    this.path = path;
  }
}

/**
 * A file past the storage's limit, refused before anything is written or read into memory.
 */
export class StorageTooLargeError extends LimitExceededError {
  /**
   * The vault path refused.
   */
  readonly path: string;

  constructor(path: string, bytes: number, limit: number) {
    super({
      code: "storage.too-large",
      message: `${path} is ${bytes} bytes; a vault file is at most ${limit} bytes`,
      context: { bytes, limit },
    });
    this.name = "StorageTooLargeError";
    this.path = path;
  }
}

/**
 * How the backend failed: a full disk or quota, access refused, or any other failure of the disk,
 * the network or the server.
 */
export type StorageFailure = "full" | "denied" | "failed";

/**
 * The backend refused or failed a read or write. The message is the backend's own, so a full
 * disk or a refused folder still reads as one where the vault says it to the person.
 */
export class StorageFailedError extends IOError {
  readonly problem: StorageFailure;

  constructor(
    problem: StorageFailure,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({ code: "storage.failed", message, context: { problem }, cause: options.cause });
    this.name = "StorageFailedError";
    this.problem = problem;
  }
}

/**
 * The failures a storage operation ends in other than a fault: what a best-effort read, save or
 * cleanup passes over by name while anything else is logged. A refused path (`VaultPathError`) is
 * not one of them, since the vault names every path itself and a refused one is a fault.
 */
export const STORAGE_ERRORS: readonly ExpectedError[] = [
  VaultFenceError,
  StorageMissingError,
  StorageExistsError,
  StorageTooLargeError,
  StorageFailedError,
];

/**
 * True for one of `STORAGE_ERRORS`: what a read of a file another device's sync may be carrying,
 * or taking away, can end in.
 */
export function isStorageError(error: unknown): boolean {
  return isExpected(error, STORAGE_ERRORS);
}
