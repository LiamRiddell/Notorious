/**
 * @module
 * SHA-256 of some bytes, for a page that cannot use the browser's own (`crypto.subtle` exists only
 * in a secure context). The CJK font files are checked against their hashes (ADR-0261), and a
 * check that quietly passed where the browser cannot hash would be no check, so the page carries
 * this small implementation of FIPS 180-4 for that case. The browser's hashing is used when it is
 * there.
 */
import { bytesToBase64 } from "./base64.ts";

/**
 * The round constants: the first 32 bits of the fractional parts of the cube roots of the first
 * 64 primes.
 */
const ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
]);

/**
 * Rotates a 32-bit word right.
 */
function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * The SHA-256 digest of `bytes`, 32 bytes.
 */
export function sha256(bytes: Uint8Array): Uint8Array {
  const length = bytes.length;
  // The message, a one bit, zeros, and the length in bits as 64 bits, in whole 64-byte blocks.
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, (length << 3) >>> 0);
  const state = new Uint32Array([
    0x6a09e667,
    0xbb67ae85,
    0x3c6ef372,
    0xa54ff53a,
    0x510e527f,
    0x9b05688c,
    0x1f83d9ab,
    0x5be0cd19,
  ]);
  const words = new Uint32Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let index = 0; index < 16; index++) words[index] = view.getUint32(block + index * 4);
    for (let index = 16; index < 64; index++) {
      const earlier = words[index - 15] ?? 0;
      const recent = words[index - 2] ?? 0;
      const small0 = rotr(earlier, 7) ^ rotr(earlier, 18) ^ (earlier >>> 3);
      const small1 = rotr(recent, 17) ^ rotr(recent, 19) ^ (recent >>> 10);
      words[index] = ((words[index - 16] ?? 0) + small0 + (words[index - 7] ?? 0) + small1) >>> 0;
    }
    compress(state, words);
  }
  const digest = new Uint8Array(32);
  const out = new DataView(digest.buffer);
  state.forEach((word, index) => out.setUint32(index * 4, word));
  return digest;
}

/**
 * Mixes one block's expanded words into the state.
 */
function compress(state: Uint32Array, words: Uint32Array): void {
  let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = state;
  for (let index = 0; index < 64; index++) {
    const big1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const choose = (e & f) ^ (~e & g);
    const first = (h + big1 + choose + (ROUND_CONSTANTS[index] ?? 0) + (words[index] ?? 0)) >>> 0;
    const big0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);
    const second = (big0 + majority) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + first) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (first + second) >>> 0;
  }
  const next = [a, b, c, d, e, f, g, h];
  for (let index = 0; index < 8; index++) {
    state[index] = ((state[index] ?? 0) + (next[index] ?? 0)) >>> 0;
  }
}

/**
 * The base64 SHA-256 of `bytes`: the browser's own where `scope` has it, else this one.
 */
export async function sha256Base64Of(bytes: Uint8Array, scope: object): Promise<string> {
  const crypto: unknown = Reflect.get(scope, "crypto");
  const subtle: unknown = typeof crypto === "object" && crypto !== null
    ? Reflect.get(crypto, "subtle")
    : undefined;
  if (typeof subtle === "object" && subtle !== null) {
    const digest: unknown = await Reflect.apply(Reflect.get(subtle, "digest"), subtle, [
      "SHA-256",
      new Uint8Array(bytes),
    ]);
    if (digest instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(digest));
  }
  return bytesToBase64(sha256(bytes));
}
