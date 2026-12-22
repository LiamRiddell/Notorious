/**
 * @module
 * An in-process fake of an S3-compatible server for the adapter's tests (#1447), listening on
 * 127.0.0.1 so every request goes through real `fetch` and real HTTP, and never a real account.
 * It holds one bucket's keys in a map, checks every request's SigV4 signature, payload hash and
 * clock as S3 does, answers conditional puts, listings with pages and continuation tokens, and S3's
 * error XML, and can be told to misbehave: overwrite, redirect, answer slowly, break off partway,
 * cut a listing short, fill up, or have its clock an hour off.
 */
import { delay } from "@notorious/common";
import { EMPTY_PAYLOAD_HASH, sha256Hex, SignatureV4 } from "../src/signatureV4.ts";

/**
 * The settings the fake server's one bucket and key take.
 */
export const FAKE_S3 = {
  region: "us-east-1",
  bucket: "vault-bucket",
  accessKeyId: "FAKEACCESSKEY",
  secretAccessKey: "fake/secret+access=key",
} as const;

/**
 * How a listing can be broken.
 */
export type ListingFault =
  | "no-token"
  | "cut-short"
  | "repeat-token"
  | "endless"
  | "foreign-keys"
  | "oversized"
  | "doctype";

/**
 * Ways the fake can misbehave, each off until a test sets it.
 */
export interface FakeS3Faults {
  overwrites?: boolean | undefined;
  noConditionalPuts?: boolean | undefined;
  redirectTo?: string | undefined;
  answerAfterMs?: number | undefined;
  dropReadsPartway?: boolean | undefined;
  listing?: ListingFault | undefined;
  full?: boolean | undefined;
  clockOffsetMs?: number | undefined;
  conflictsFirst?: number | undefined;
}

const ENCODER = new TextEncoder();
const SKEW_ALLOWED_MS = 15 * 60_000;

function xmlText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * S3's error answer.
 */
export function s3Error(
  status: number,
  code: string,
  extra = "",
  headers: Record<string, string> = {},
): Response {
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code>` +
    `<Message>${code} from the fake</Message>${extra}<RequestId>1</RequestId></Error>`;
  return new Response(body, { status, headers: { "content-type": "application/xml", ...headers } });
}

/**
 * The time a SigV4 stamp names, `20130524T000000Z`, in milliseconds.
 */
function stampTime(stamp: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (match === null) return Number.NaN;
  const [, year, month, day, hour, minute, second] = match;
  return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
}

/**
 * One listing entry: a key of a file, or the prefix of a folder ending in `/`.
 */
interface Listed {
  readonly value: string;
  readonly isFolder: boolean;
}

/**
 * The fake server. `start` it, point the adapter at `endpoint`, and `close` it at the end.
 */
export class FakeS3Server {
  readonly objects = new Map<string, Uint8Array>();
  readonly faults: FakeS3Faults = {};
  readonly requests: string[] = [];
  pageSize = 1000;
  #bucketExists = true;
  #conflictsGiven = 0;
  #endlessPage = 0;
  readonly #signer = new SignatureV4(FAKE_S3, FAKE_S3.region);
  readonly #server: Deno.HttpServer<Deno.NetAddr>;

  private constructor() {
    this.#server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen: () => {} },
      (request) => this.#handle(request),
    );
  }

  /**
   * Starts a fake server with an empty bucket.
   */
  static start(): FakeS3Server {
    return new FakeS3Server();
  }

  /**
   * Where the server listens, as an endpoint.
   */
  get endpoint(): string {
    return `http://127.0.0.1:${this.#server.addr.port}`;
  }

  /**
   * Removes the bucket, as an owner who deletes it does.
   */
  removeBucket(): void {
    this.#bucketExists = false;
  }

  /**
   * Stops the server, waiting for requests in flight.
   */
  async close(): Promise<void> {
    await this.#server.shutdown();
  }

  async #handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.requests.push(`${request.method} ${url.pathname}${url.search}`);
    if (this.faults.answerAfterMs !== undefined) {
      await delay(this.faults.answerAfterMs);
    }
    if (this.faults.redirectTo !== undefined) {
      return new Response(null, {
        status: 307,
        headers: { location: `${this.faults.redirectTo}${url.pathname}` },
      });
    }
    const body = new Uint8Array(await request.arrayBuffer());
    const refused = await this.#checkSigned(request, url, body);
    if (refused !== null) return refused;
    const [, bucket = "", ...rest] = url.pathname.split("/");
    if (bucket !== FAKE_S3.bucket || !this.#bucketExists) {
      return request.method === "HEAD"
        ? new Response(null, { status: 404 })
        : s3Error(404, "NoSuchBucket");
    }
    const key = rest.map((segment) => decodeURIComponent(segment)).join("/");
    if (key === "") return this.#bucket(request, url);
    return this.#object(request, key, body);
  }

  /**
   * Checks the signature as S3 does: the key, the clock, the payload's hash and the signature
   * over the headers named as signed.
   */
  async #checkSigned(
    request: Request,
    url: URL,
    body: Uint8Array<ArrayBuffer>,
  ): Promise<Response | null> {
    // The header names the key and the headers signed; the clock and the payload are checked
    // before the signature, as S3 does, and then the request is signed again here to compare.
    const authorization = request.headers.get("authorization") ?? "";
    const parsed =
      /^AWS4-HMAC-SHA256 Credential=([^/]+)\/\d{8}\/[a-z0-9-]+\/s3\/aws4_request,SignedHeaders=([a-z0-9;-]+),Signature=[0-9a-f]{64}$/
        .exec(authorization);
    if (parsed === null || parsed[1] !== FAKE_S3.accessKeyId) {
      return s3Error(403, "InvalidAccessKeyId");
    }
    const serverNow = Date.now() + (this.faults.clockOffsetMs ?? 0);
    const time = stampTime(request.headers.get("x-amz-date") ?? "");
    if (!(Math.abs(time - serverNow) <= SKEW_ALLOWED_MS)) {
      const serverTime = new Date(serverNow).toISOString();
      return s3Error(403, "RequestTimeTooSkewed", `<ServerTime>${serverTime}</ServerTime>`, {
        date: new Date(serverNow).toUTCString(),
      });
    }
    const payloadHash = body.byteLength === 0 ? EMPTY_PAYLOAD_HASH : await sha256Hex(body);
    if (request.headers.get("x-amz-content-sha256") !== payloadHash) {
      return s3Error(400, "XAmzContentSHA256Mismatch");
    }
    const signed = new Headers();
    for (const name of (parsed[2] ?? "").split(";")) {
      if (["host", "x-amz-date", "x-amz-content-sha256", "x-amz-security-token"].includes(name)) {
        continue;
      }
      signed.set(name, request.headers.get(name) ?? "");
    }
    await this.#signer.sign(
      { method: request.method, url, headers: signed },
      payloadHash,
      new Date(time),
    );
    return signed.get("authorization") === authorization
      ? null
      : s3Error(403, "SignatureDoesNotMatch");
  }

  #bucket(request: Request, url: URL): Response {
    if (request.method === "HEAD") return new Response(null, { status: 200 });
    if (request.method === "GET" && url.searchParams.get("list-type") === "2") {
      return this.#listing(url);
    }
    return s3Error(405, "MethodNotAllowed");
  }

  #object(request: Request, key: string, body: Uint8Array): Response {
    const held = this.objects.get(key);
    switch (request.method) {
      case "GET":
        if (held === undefined) return s3Error(404, "NoSuchKey");
        return this.faults.dropReadsPartway === true
          ? brokenAnswer(held)
          : new Response(held.slice());
      case "HEAD":
        return new Response(null, {
          status: held === undefined ? 404 : 200,
          headers: { "content-length": String(held?.byteLength ?? 0) },
        });
      case "DELETE":
        this.objects.delete(key);
        return new Response(null, { status: 204 });
      case "PUT":
        return this.#put(request, key, body);
      default:
        return s3Error(405, "MethodNotAllowed");
    }
  }

  #put(request: Request, key: string, body: Uint8Array): Response {
    const conditional = request.headers.get("if-none-match") === "*";
    if (conditional && this.faults.noConditionalPuts === true) {
      return s3Error(501, "NotImplemented");
    }
    if (conditional && this.#conflictsGiven < (this.faults.conflictsFirst ?? 0)) {
      this.#conflictsGiven += 1;
      return s3Error(409, "ConditionalRequestConflict");
    }
    // Nothing below waits, so the check and the placing are one step, as on S3.
    if (conditional && this.objects.has(key) && this.faults.overwrites !== true) {
      return s3Error(412, "PreconditionFailed");
    }
    if (this.faults.full === true) return s3Error(507, "XMinioStorageFull");
    this.objects.set(key, body.slice());
    return new Response(null, { status: 200, headers: { etag: '"fake"' } });
  }

  /**
   * The keys and folder prefixes directly inside `prefix`, sorted as S3 sorts them.
   */
  #entries(prefix: string): Listed[] {
    const entries = new Map<string, boolean>();
    for (const key of this.objects.keys()) {
      if (!key.startsWith(prefix)) continue;
      const slash = key.indexOf("/", prefix.length);
      if (slash === -1) entries.set(key, false);
      else entries.set(key.slice(0, slash + 1), true);
    }
    return [...entries].map(([value, isFolder]) => ({ value, isFolder }))
      .sort((left, right) => left.value < right.value ? -1 : 1);
  }

  #listing(url: URL): Response {
    // A page starts after the token, which is the last entry of the page before; a fault then
    // breaks the page the way a broken or hostile server would.
    const prefix = url.searchParams.get("prefix") ?? "";
    const maxKeys = Math.min(Number(url.searchParams.get("max-keys") ?? 1000), this.pageSize);
    const after = url.searchParams.get("continuation-token");
    const entries = this.#entries(prefix).filter((entry) => after === null || entry.value > after);
    const page = entries.slice(0, maxKeys);
    const truncated = entries.length > page.length;
    const last = page.at(-1)?.value;
    let token = truncated && last !== undefined
      ? `<NextContinuationToken>${xmlText(last)}</NextContinuationToken>`
      : "";
    let items = page.map((entry) =>
      entry.isFolder
        ? `<CommonPrefixes><Prefix>${encodeURIComponent(entry.value)}</Prefix></CommonPrefixes>`
        : `<Contents><Key>${encodeURIComponent(entry.value)}</Key><Size>1</Size></Contents>`
    ).join("");
    let isTruncated = truncated;
    switch (this.faults.listing) {
      case "no-token":
        isTruncated = true;
        token = "";
        break;
      case "repeat-token":
        isTruncated = true;
        token = "<NextContinuationToken>same</NextContinuationToken>";
        break;
      case "endless":
        this.#endlessPage += 1;
        isTruncated = true;
        token = `<NextContinuationToken>page${this.#endlessPage}</NextContinuationToken>`;
        items = `<Contents><Key>${prefix}endless${this.#endlessPage}.bin</Key></Contents>`;
        break;
      case "foreign-keys":
        items += [
          "other/x.bin",
          `${prefix}a/b.bin`,
          `${prefix}..`,
          `${prefix}%2e%2e`,
          `${prefix}%ZZ`,
          `${prefix}.hidden`,
          `${prefix}a%20b`,
        ]
          .map((key) => `<Contents><Key>${key}</Key></Contents>`).join("");
        break;
      default:
        break;
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${FAKE_S3.bucket}</Name>` +
      `<Prefix>${encodeURIComponent(prefix)}</Prefix><KeyCount>${page.length}</KeyCount>` +
      `<MaxKeys>${maxKeys}</MaxKeys><Delimiter>%2F</Delimiter><EncodingType>url</EncodingType>` +
      `<IsTruncated>${isTruncated}</IsTruncated>${token}${items}</ListBucketResult>`;
    return new Response(this.#brokenListing(xml), {
      headers: { "content-type": "application/xml" },
    });
  }

  #brokenListing(xml: string): string {
    switch (this.faults.listing) {
      case "cut-short":
        return xml.slice(0, Math.floor(xml.length / 2));
      case "oversized":
        return xml.replace("<Name>", `<!--${"x".repeat(4 * 1024 * 1024)}--><Name>`);
      case "doctype":
        return `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]>` +
          xml.slice(xml.indexOf("\n") + 1).replace("<Name>", "<Name>&lol2;");
      default:
        return xml;
    }
  }
}

/**
 * An answer that sends half its bytes and then breaks, as a dropped connection does.
 */
function brokenAnswer(bytes: Uint8Array): Response {
  const half = bytes.slice(0, Math.floor(bytes.byteLength / 2));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Closing short of the declared length makes the server drop the connection.
      controller.enqueue(half);
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-length": String(bytes.byteLength) } });
}

/**
 * Bytes of `text`, for tests.
 */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return ENCODER.encode(text);
}
