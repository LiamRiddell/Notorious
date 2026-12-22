/**
 * @module
 * A device's own key for one vault (ADR-0404 §4): an Ed25519 key pair through Web Crypto, made from
 * 32 random bytes the core keeps in the OS key store as `Notorious/device/<vault id>`, beside the
 * vault's key. The private half never leaves the vault worker once handed to it; the public half is
 * entered in the vault's device ledger, and every chunk, snapshot signature and decision this device
 * writes is signed with it. Measured on Windows: 205 µs to sign and 179 µs to check a 4 KB chunk
 * (#1661).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { digestible } from "./files.ts";

/**
 * The bytes a device key is made from.
 */
export const DEVICE_SEED_BYTES = 32;

/**
 * The bytes of an Ed25519 public key.
 */
export const PUBLIC_KEY_BYTES = 32;

/**
 * The bytes of an Ed25519 signature.
 */
export const SIGNATURE_BYTES = 64;

/**
 * The fixed start of an Ed25519 private key in PKCS #8, before its 32 seed bytes (RFC 8410).
 */
const PKCS8_PREFIX = new Uint8Array([
  0x30,
  0x2e,
  0x02,
  0x01,
  0x00,
  0x30,
  0x05,
  0x06,
  0x03,
  0x2b,
  0x65,
  0x70,
  0x04,
  0x22,
  0x04,
  0x20,
]);

/**
 * A device's key pair for one vault, ready to sign: the private key, which cannot be exported, and
 * the public key's 32 bytes.
 */
export interface DeviceKey {
  readonly signing: CryptoKey;
  readonly publicKey: Uint8Array;
}

/**
 * A device key that cannot be used, refused by name.
 */
export class DeviceKeyError extends ArgumentError {
  constructor(message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "vault.device-refused", message, cause: options.cause });
    this.name = "DeviceKeyError";
  }
}

/**
 * 32 fresh random bytes to make a device key from.
 */
export function newDeviceSeed(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(DEVICE_SEED_BYTES));
}

/**
 * The key pair made from `seed`. The same seed always gives the same pair, which is what lets the
 * core keep only the seed.
 */
export async function deviceKeyFrom(seed: Uint8Array): Promise<DeviceKey> {
  if (!(seed instanceof Uint8Array) || seed.byteLength !== DEVICE_SEED_BYTES) {
    throw new DeviceKeyError(`a device key is made from ${DEVICE_SEED_BYTES} bytes`);
  }
  const pkcs8 = new Uint8Array(PKCS8_PREFIX.byteLength + DEVICE_SEED_BYTES);
  pkcs8.set(PKCS8_PREFIX, 0);
  pkcs8.set(seed, PKCS8_PREFIX.byteLength);
  // The public half is read once from a key that can be exported, then only a key that cannot be
  // exported is kept for signing.
  const open = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", open);
  const publicKey = typeof jwk.x === "string" ? decodeBase64Url(jwk.x) : null;
  if (publicKey === null || publicKey.byteLength !== PUBLIC_KEY_BYTES) {
    throw new DeviceKeyError("the device key's public half could not be read");
  }
  const signing = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, [
    "sign",
  ]);
  pkcs8.fill(0);
  return { signing, publicKey };
}

/**
 * Signs `bytes` with a device key.
 */
export async function signWith(key: DeviceKey, bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.sign({ name: "Ed25519" }, key.signing, digestible(bytes)),
  );
}

/**
 * Keys already imported for checking, by their bytes as base 64, so a vault's chunks are checked
 * without importing a device's key again for each one.
 */
const VERIFYING = new Map<string, Promise<CryptoKey>>();

/**
 * The most verifying keys kept at once; past it the oldest is let go.
 */
const MAX_VERIFYING = 4_096;

/**
 * True when `signature` is `publicKey`'s over `bytes`. A key or signature of the wrong size never
 * verifies.
 */
export async function verifyWith(
  publicKey: Uint8Array,
  bytes: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  if (publicKey.byteLength !== PUBLIC_KEY_BYTES || signature.byteLength !== SIGNATURE_BYTES) {
    return false;
  }
  const name = encodeBase64(publicKey);
  let key = VERIFYING.get(name);
  if (key === undefined) {
    key = crypto.subtle.importKey("raw", digestible(publicKey), { name: "Ed25519" }, false, [
      "verify",
    ]);
    if (VERIFYING.size >= MAX_VERIFYING) {
      const oldest = VERIFYING.keys().next().value;
      if (oldest !== undefined) VERIFYING.delete(oldest);
    }
    VERIFYING.set(name, key);
  }
  return await crypto.subtle.verify(
    { name: "Ed25519" },
    await key,
    digestible(signature),
    digestible(bytes),
  );
}

/**
 * A public key as the ledger writes it.
 */
export function publicKeyText(publicKey: Uint8Array): string {
  return encodeBase64(publicKey);
}

/**
 * A 32-byte key in base 64: 43 characters and one pad.
 */
const KEY_TEXT = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

/**
 * A 32-byte key in base 64 in the URL's alphabet, unpadded, as a JSON Web Key holds it.
 */
const KEY_TEXT_URL = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/**
 * Whether `key` is all zero bytes: a small-order point, never a device's real key, so a ledger
 * naming it is refused rather than trusted.
 */
function isZeroKey(key: Uint8Array): boolean {
  return key.every((byte) => byte === 0);
}

/**
 * A public key read back from the ledger, or null when the text is not one, or names the
 * all-zero key.
 */
export function readPublicKey(text: string): Uint8Array | null {
  if (typeof text !== "string" || !KEY_TEXT.test(text)) return null;
  const key = decodeBase64(text);
  return isZeroKey(key) ? null : key;
}

/**
 * A key's bytes from a JSON Web Key's field, or null when it is not 32 bytes.
 */
function decodeBase64Url(text: string): Uint8Array | null {
  if (!KEY_TEXT_URL.test(text)) return null;
  const key = decodeBase64(text.replaceAll("-", "+").replaceAll("_", "/") + "=");
  return isZeroKey(key) ? null : key;
}
