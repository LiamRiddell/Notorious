/**
 * @module
 * The failures the vault worker's best-effort work expects and passes over by name, logging
 * anything else (ADR-0321): a storage error from a vault file (`STORAGE_ERRORS`, #1422), or one of
 * the disk's own errors from a crash journal in the app data folder, which a save or an unload
 * clears beside its vault files (journal.ts, threadJournal.ts).
 */
import { type ExpectedError, isExpected } from "@notorious/validation/errors";
import { STORAGE_ERRORS } from "@notorious/storage";

/**
 * What a read, save or cleanup that touches a vault's storage and its journals expects.
 */
export const FILE_SYSTEM_ERRORS: readonly ExpectedError[] = [
  ...STORAGE_ERRORS,
  ...Object.values(Deno.errors),
];

/**
 * True for one of `FILE_SYSTEM_ERRORS`: what reading a file that another device's sync may be
 * carrying, or taking away, can end in. A caller skips the file on these and throws anything
 * else on, since anything else is a fault.
 */
export function isFileSystemError(error: unknown): boolean {
  return isExpected(error, FILE_SYSTEM_ERRORS);
}
