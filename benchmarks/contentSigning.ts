/**
 * @module
 * What signing costs in vault format 3 (ADR-0404 §3 and §4), through Web Crypto as the vault
 * worker would call it: an Ed25519 signature over a 4 KB chunk and its check, and naming a 1 MB
 * blob by HMAC-SHA256 under a key against its plain SHA-256.
 */
import { ArgumentOutOfRangeError, NotSupportedError } from "@notorious/validation/errors";

/**
 * The bytes of the chunk signed, about what a save of a few edits writes.
 */
export const CHUNK_BYTES = 4096;

/**
 * The bytes of the blob named.
 */
export const BLOB_BYTES = 1024 * 1024;

/**
 * The cost of signing and checking one chunk, and what the checks said.
 */
export interface SigningResult {
  readonly signMs: number;
  readonly verifyMs: number;
  readonly signatureBytes: number;
  /**
   * Whether every signature checked against the chunk it was made over.
   */
  readonly verified: boolean;
  /**
   * Whether the signature was refused for the same chunk with one byte changed.
   */
  readonly tamperedRefused: boolean;
}

/**
 * Refuses a count of rounds that is not a whole number of at least one.
 */
function checkRounds(rounds: number): void {
  if (!Number.isSafeInteger(rounds) || rounds < 1) {
    throw new ArgumentOutOfRangeError({
      message: "rounds must be a whole number of at least 1",
      context: { argument: "rounds" },
    });
  }
}

/**
 * Random bytes, filled 64 KB at a time, the most `getRandomValues` fills at once.
 */
export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  for (let at = 0; at < length; at += 65_536) {
    crypto.getRandomValues(bytes.subarray(at, Math.min(length, at + 65_536)));
  }
  return bytes;
}

/**
 * A new Ed25519 key pair, as a device makes for each vault.
 */
async function devicePair(): Promise<CryptoKeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
  if (!("privateKey" in pair)) {
    throw new NotSupportedError({ message: "Ed25519 gave no key pair" });
  }
  return pair;
}

/**
 * Signs a random 4 KB chunk `rounds` times and checks the signature `rounds` times, and returns
 * the mean milliseconds of each. One byte of the chunk is then changed, and the signature must be
 * refused for it.
 */
export async function measureSigning(rounds: number): Promise<SigningResult> {
  checkRounds(rounds);
  const pair = await devicePair();
  const chunk = randomBytes(CHUNK_BYTES);
  let signature = new Uint8Array(0);
  // Signing, then checking, each timed as a whole and divided by the rounds.
  let started = performance.now();
  for (let round = 0; round < rounds; round++) {
    signature = new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, chunk));
  }
  const signMs = (performance.now() - started) / rounds;
  let verified = true;
  started = performance.now();
  for (let round = 0; round < rounds; round++) {
    const good = await crypto.subtle.verify("Ed25519", pair.publicKey, signature, chunk);
    verified &&= good;
  }
  const verifyMs = (performance.now() - started) / rounds;
  // A chunk changed by one bit after signing must be refused.
  const tampered = chunk.slice();
  tampered[0] = (tampered[0] ?? 0) ^ 1;
  const accepted = await crypto.subtle.verify("Ed25519", pair.publicKey, signature, tampered);
  return {
    signMs,
    verifyMs,
    signatureBytes: signature.byteLength,
    verified,
    tamperedRefused: !accepted,
  };
}

/**
 * The mean milliseconds of naming a 1 MB blob by HMAC-SHA256 under a key, and by its SHA-256.
 */
export async function measureNaming(
  rounds: number,
): Promise<{ readonly hmacMs: number; readonly sha256Ms: number }> {
  checkRounds(rounds);
  const blob = randomBytes(BLOB_BYTES);
  const key = await crypto.subtle.importKey(
    "raw",
    randomBytes(32),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  let started = performance.now();
  for (let round = 0; round < rounds; round++) await crypto.subtle.sign("HMAC", key, blob);
  const hmacMs = (performance.now() - started) / rounds;
  started = performance.now();
  for (let round = 0; round < rounds; round++) await crypto.subtle.digest("SHA-256", blob);
  return { hmacMs, sha256Ms: (performance.now() - started) / rounds };
}
