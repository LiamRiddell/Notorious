/**
 * @module
 * AWS Signature Version 4 for S3 requests, written against the published algorithm with Web
 * Crypto and no SDK (#1447, ADR-0333). Every request the S3 adapter sends is signed here: its
 * method, path, query, the headers it sets and the SHA-256 of its body go into a canonical
 * request, whose hash is signed with a key derived from the secret for the day, the region and
 * the service. The secret itself never leaves this module and never goes on the wire. The body's
 * real hash is signed (never `UNSIGNED-PAYLOAD`), so the server refuses an upload whose bytes
 * changed or were cut short on the way.
 *
 * ```mermaid
 * flowchart LR
 *   Request["method, URL, headers,<br/>body hash"] --> Canonical["canonical request"]
 *   Canonical --> Sign["string to sign<br/>(time, scope, hash)"]
 *   Secret["secret"] --> Key["signing key<br/>date, region, s3"]
 *   Key --> Signature
 *   Sign --> Signature["HMAC-SHA256"]
 *   Signature --> Header["Authorization header"]
 * ```
 */
import { bytesToHex } from "@notorious/common";

/**
 * The credentials a request is signed with.
 */
export interface S3Credentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /**
   * A session token from temporary credentials, sent and signed as `x-amz-security-token`.
   */
  readonly sessionToken?: string | undefined;
}

/**
 * A request to sign: its method, address and headers. Signing adds its own headers to `headers`.
 */
export interface SigningRequest {
  readonly method: string;
  readonly url: URL;
  readonly headers: Headers;
}

/**
 * The SHA-256 of no bytes, the payload hash of a request without a body.
 */
export const EMPTY_PAYLOAD_HASH =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const ENCODER = new TextEncoder();

/**
 * The SHA-256 of `bytes`, as lowercase hexadecimal.
 */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

async function hmac(key: Uint8Array<ArrayBuffer>, text: string): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, ENCODER.encode(text)));
}

/**
 * Text encoded as SigV4 asks: every byte but the unreserved letters, digits and `-._~` as `%XX`,
 * uppercase, so `encodeURIComponent`'s leftovers `!'()*` are encoded too.
 */
export function encodeStrictly(text: string): string {
  return encodeURIComponent(text).replaceAll(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * The time as SigV4 writes it, `20130524T000000Z`.
 */
export function amzDate(time: Date): string {
  return time.toISOString().replaceAll(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * The path of `url` as the canonical request holds it: each segment decoded once and encoded
 * strictly, never twice, as S3 asks.
 */
export function canonicalPath(url: URL): string {
  return url.pathname.split("/").map((segment) => encodeStrictly(decodeURIComponent(segment)))
    .join("/");
}

/**
 * The query of `url` as the canonical request holds it: each name and value encoded strictly,
 * sorted by name and then value, a name with no value written `name=`.
 */
export function canonicalQuery(url: URL): string {
  const pairs = [...url.searchParams].map(([name, value]) => [
    encodeStrictly(name),
    encodeStrictly(value),
  ]);
  pairs.sort(([leftName = "", leftValue = ""], [rightName = "", rightValue = ""]) =>
    leftName === rightName
      ? (leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0)
      : (leftName < rightName ? -1 : 1)
  );
  return pairs.map(([name, value]) => `${name}=${value}`).join("&");
}

/**
 * The signed headers' lines and names: `host` and every header the request sets, lowercase and
 * sorted, each value trimmed with its runs of spaces made one.
 */
export function canonicalHeaders(request: SigningRequest): { lines: string; names: string } {
  const values = new Map<string, string>([["host", request.url.host]]);
  for (const [name, value] of request.headers) {
    values.set(name.toLowerCase(), value.trim().replaceAll(/ +/g, " "));
  }
  const names = [...values.keys()].sort();
  return {
    lines: names.map((name) => `${name}:${values.get(name) ?? ""}\n`).join(""),
    names: names.join(";"),
  };
}

/**
 * The canonical request SigV4 signs, and the names of the headers it signed.
 */
export function canonicalRequest(
  request: SigningRequest,
  payloadHash: string,
): { text: string; signedHeaders: string } {
  const headers = canonicalHeaders(request);
  const text = [
    request.method,
    canonicalPath(request.url),
    canonicalQuery(request.url),
    headers.lines,
    headers.names,
    payloadHash,
  ].join("\n");
  return { text, signedHeaders: headers.names };
}

/**
 * Signs requests for one region and service with one set of credentials, keeping the day's
 * signing key so it is derived once a day rather than once a request.
 */
export class SignatureV4 {
  readonly #credentials: S3Credentials;
  readonly #region: string;
  readonly #service: string;
  #key: { readonly day: string; readonly bytes: Uint8Array<ArrayBuffer> } | null = null;

  constructor(credentials: S3Credentials, region: string, service = "s3") {
    this.#credentials = credentials;
    this.#region = region;
    this.#service = service;
  }

  /**
   * Signs `request` at `time`: sets `x-amz-date`, `x-amz-content-sha256`, the session token
   * when there is one, and `authorization`.
   */
  async sign(request: SigningRequest, payloadHash: string, time: Date): Promise<void> {
    const stamp = amzDate(time);
    const day = stamp.slice(0, 8);
    request.headers.set("x-amz-date", stamp);
    request.headers.set("x-amz-content-sha256", payloadHash);
    const token = this.#credentials.sessionToken;
    if (token !== undefined) request.headers.set("x-amz-security-token", token);
    const canonical = canonicalRequest(request, payloadHash);
    const scope = `${day}/${this.#region}/${this.#service}/aws4_request`;
    const toSign = [
      "AWS4-HMAC-SHA256",
      stamp,
      scope,
      await sha256Hex(ENCODER.encode(canonical.text)),
    ].join("\n");
    const signature = bytesToHex(await hmac(await this.#signingKey(day), toSign));
    request.headers.set(
      "authorization",
      `AWS4-HMAC-SHA256 Credential=${this.#credentials.accessKeyId}/${scope},` +
        `SignedHeaders=${canonical.signedHeaders},Signature=${signature}`,
    );
  }

  /**
   * The key for `day`, derived from the secret through the date, region and service.
   */
  async #signingKey(day: string): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#key?.day === day) return this.#key.bytes;
    let key = ENCODER.encode(`AWS4${this.#credentials.secretAccessKey}`);
    for (const part of [day, this.#region, this.#service, "aws4_request"]) {
      key = await hmac(key, part);
    }
    this.#key = { day, bytes: key };
    return key;
  }
}
