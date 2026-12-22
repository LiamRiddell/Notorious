/**
 * @module
 * Keyed hashes made from an encrypted vault's key (ADR-0404 §1 and §3). One 32-byte vault key
 * serves several purposes, and each derives its own HMAC-SHA256 key with HKDF-SHA256 under its own
 * salt and label, so a hash made for one purpose never stands in for another, and none of them is
 * the key that seals files:
 *
 * - `manifest`: the MAC an encrypted vault's `notorious.json` carries, so a manifest that lost its
 *   `encryption`, or names another first device, is refused once the key is in hand;
 * - `names`: the name a blob is stored under, so nobody without the key can test whether a vault
 *   holds a file they know.
 *
 * Measured on Windows: an HMAC of 1 MB costs 0.61 ms against 0.60 ms for a plain SHA-256 (#1661).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { digestible } from "./files.ts";

/**
 * What a keyed hash is made for.
 */
export type MacPurpose = "manifest" | "names";

/**
 * The bytes of a vault key.
 */
const VAULT_KEY_BYTES = 32;

/**
 * The bytes of one HMAC-SHA256.
 */
export const MAC_BYTES = 32;

/**
 * The HKDF salt and label (HKDF's `info`) of one purpose.
 */
interface MacLabels {
  readonly salt: Uint8Array;
  readonly label: Uint8Array;
}

const ENCODER = new TextEncoder();

/**
 * Each purpose's salt and label, written once: changing one changes every hash made with it.
 */
const LABELS: Readonly<Record<MacPurpose, MacLabels>> = Object.freeze({
  manifest: {
    salt: ENCODER.encode("notorious vault manifest"),
    label: ENCODER.encode("notorious manifest mac 1"),
  },
  names: {
    salt: ENCODER.encode("notorious vault names"),
    label: ENCODER.encode("notorious blob names 1"),
  },
});

/**
 * The labels of `purpose`. A purpose that is neither (a prototype name, a look-alike) is refused,
 * so no keyed hash is ever made under labels nobody chose.
 */
function labelsOf(purpose: unknown): MacLabels {
  if (purpose === "manifest") return LABELS.manifest;
  if (purpose === "names") return LABELS.names;
  throw new ArgumentError({
    code: "vault.mac-refused",
    message: "a keyed hash is made for the manifest or for names",
  });
}

/**
 * A vault's HMAC-SHA256 key for one purpose, ready to hash and to check. The key cannot be
 * exported, and the vault key it came from is not kept.
 */
export class VaultMac {
  readonly purpose: MacPurpose;
  readonly #key: CryptoKey;

  private constructor(key: CryptoKey, purpose: MacPurpose) {
    this.#key = key;
    this.purpose = purpose;
  }

  /**
   * The key for `purpose`, made from the vault key's 32 bytes. Bytes that are not 32 long, or are
   * all one value, are no vault's key and are refused.
   */
  static async from(keyBytes: unknown, purpose: MacPurpose): Promise<VaultMac> {
    // Step 1: the purpose and the bytes are checked before any key is made.
    const labels = labelsOf(purpose);
    if (!(keyBytes instanceof Uint8Array) || keyBytes.byteLength !== VAULT_KEY_BYTES) {
      throw new ArgumentError({ code: "vault.mac-refused", message: "a vault key is 32 bytes" });
    }
    if (keyBytes.every((byte) => byte === keyBytes[0])) {
      throw new ArgumentError({
        code: "vault.mac-refused",
        message: "a vault key's bytes are never all the same",
      });
    }
    // Step 2: one HKDF base from the 32 bytes, and the purpose's HMAC key derived from it.
    const base = await crypto.subtle.importKey("raw", digestible(keyBytes), "HKDF", false, [
      "deriveKey",
    ]);
    const [salt, label] = [digestible(labels.salt), digestible(labels.label)];
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: label },
      base,
      { name: "HMAC", hash: "SHA-256", length: MAC_BYTES * 8 },
      false,
      ["sign", "verify"],
    );
    return new VaultMac(key, purpose);
  }

  /**
   * The keyed hash of `bytes`.
   */
  async sign(bytes: Uint8Array): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.sign("HMAC", this.#key, digestible(bytes)));
  }

  /**
   * True when `mac` is the keyed hash of `bytes`, compared in constant time.
   */
  async verify(bytes: Uint8Array, mac: Uint8Array): Promise<boolean> {
    if (mac.byteLength !== MAC_BYTES) return false;
    return await crypto.subtle.verify("HMAC", this.#key, digestible(mac), digestible(bytes));
  }
}

/**
 * `bytes` as lowercase hex.
 */
export function hexOf(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The bytes of lowercase hex text, or null when it is not even-length lowercase hex.
 */
export function bytesOfHex(text: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})*$/.test(text)) return null;
  const bytes = new Uint8Array(text.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
