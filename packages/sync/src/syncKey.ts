/**
 * @module
 * The vault's key as sync uses it (#1423, #1483): the same 32 bytes that seal an encrypted vault's
 * files, derived for the `sync` purpose under their own salt and label, so a file sealed for the
 * backend never opens as a file of the vault, and the other way round. The sealing itself lives in
 * `@notorious/storage`, below both the vault and sync; this module keeps the names sync has always
 * used for it, and the bytes it seals are the same as they were.
 */
import {
  newKeyBytes,
  SEALING_KEY_BYTES,
  SealingKey,
  SealKeyError,
  type SealKeyProblem,
} from "@notorious/storage";

/**
 * The bytes of a sync key: 256 bits.
 */
export const SYNC_KEY_BYTES = SEALING_KEY_BYTES;

/**
 * A vault's sync key, ready to seal and open the files sent to a backend.
 */
export type SyncKey = SealingKey;

/**
 * Makes sync keys: `SyncKey.from(bytes)` derives the key for the `sync` purpose from the vault's
 * 32 bytes, refusing any other length, and bytes that are all one value, as `SyncKeyError`.
 */
export const SyncKey: { from(bytes: unknown): Promise<SyncKey> } = Object.freeze({
  from: (bytes: unknown): Promise<SyncKey> => SealingKey.from(bytes, "sync"),
});

/**
 * A sync key that is not one, or a backend whose files were sealed with another key.
 */
export const SyncKeyError: typeof SealKeyError = SealKeyError;

/**
 * Why a sync key was refused.
 */
export type SyncKeyProblem = SealKeyProblem;

/**
 * Makes the 32 bytes of a new sync key from the platform's secure random source.
 */
export const newSyncKeyBytes: () => Uint8Array = newKeyBytes;
