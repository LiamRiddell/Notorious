/**
 * @module
 * What an encrypted vault's manifest says about its encryption (#1483, ADR-0339): the scheme its
 * files are sealed with and a key check, so a vault is known to be encrypted before any key is
 * asked for, and a key that is not the vault's is told apart from a damaged file. The manifest is
 * written once and holds no key: the 32-byte key lives only in the operating system's key store.
 *
 * The key check is eight bytes derived from the key for the `files` purpose, the same eight bytes
 * the header of every sealed file carries, so it reveals nothing a copy of the folder does not
 * already hold, and 64 bits of a key derived with HKDF-SHA256 tell nothing of the other 192.
 */
import { fieldsOf, type Infer, literal, text } from "@notorious/validation";
import { type SealedFileError, type SealingKey, SealKeyError } from "@notorious/storage";
import { VaultFileError } from "./files.ts";

/**
 * The one scheme this build seals a vault's files with: AES-256-GCM under a key derived from the
 * vault's key with HKDF-SHA256, a fresh nonce for every file, the vault path bound in.
 */
export const ENCRYPTION_SCHEME = "aes-256-gcm-hkdf-sha256";

/**
 * What the `encryption` field of `notorious.json` holds. A scheme this build does not know is
 * refused as a damaged manifest, so a newer scheme is never read as an older one.
 */
export const ENCRYPTION = fieldsOf({
  scheme: literal(ENCRYPTION_SCHEME),
  keyCheck: text({ min: 16, max: 16, pattern: /^[0-9a-f]{16}$/ }),
});

/**
 * The encryption a manifest names.
 */
export type VaultEncryption = Infer<typeof ENCRYPTION>;

/**
 * The encryption field for a vault whose files are sealed with `key`.
 */
export function encryptionOf(key: SealingKey): VaultEncryption {
  return { scheme: ENCRYPTION_SCHEME, keyCheck: key.checkHex };
}

/**
 * True when `key` is the key the manifest's encryption names.
 */
export function isKeyOf(encryption: VaultEncryption, key: SealingKey): boolean {
  return encryption.keyCheck === key.checkHex;
}

/**
 * The error a vault reads a refused file of an encrypted vault as. A sealed file that fails its
 * check, is cut short, is not sealed at all or was sealed with another key is treated exactly as a
 * damaged chunk or snapshot is: skipped and listed by name in the vault's health, never read as
 * empty and never replaced, so the good files around it still open.
 */
export function damagedFile(refusal: SealedFileError | SealKeyError): VaultFileError {
  const problem = refusal instanceof SealKeyError ? "other_key" : refusal.problem;
  return new VaultFileError(problem, refusal.message, { cause: refusal });
}
