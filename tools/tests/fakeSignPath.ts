/**
 * @module
 * A stand-in for SignPath's REST API that the signing tests give to the SignPath adapter as its
 * `fetch` (tools/signPath.ts, ADR-0346), so no test reaches the network. It checks the bearer
 * token, reads the submitted form and zip, signs each file the way Authenticode does (it adds a
 * certificate table and changes the checksum and the security directory entry), walks a request
 * through the statuses a test gives it, and answers the signed zip. Each knob makes it misbehave
 * in one way a real service, a network or an attacker could: a refusal, a busy answer, an address
 * outside the organization, a swapped file, a hang.
 *
 * It also builds the small portable executables the tests sign.
 */
import { readZip } from "../zipReader.ts";
import { zipArchive, type ZipEntry } from "../zipArchive.ts";

/**
 * The token the fake accepts by default. It is long and distinctive so a test can search any
 * output for it.
 */
export const FAKE_TOKEN = "fake-token-Zq7Xv9Lm2Pw4Rt6Yb8Nc";

/**
 * The organization id the fake serves by default.
 */
export const FAKE_ORGANIZATION = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

/**
 * The id the fake gives its one signing request.
 */
export const FAKE_REQUEST = "5f0e9d8c-7b6a-4c5d-8e3f-2a1b0c9d8e7f";

/**
 * Where the fake's pieces of a portable executable sit; the layout is the 64-bit one.
 */
const HEADER_AT = 0x80;
const OPTIONAL_AT = HEADER_AT + 24;
const CHECKSUM_AT = OPTIONAL_AT + 64;
const SECURITY_AT = OPTIONAL_AT + 144;
const BODY_AT = 0x200;

/**
 * A small portable executable of `size` bytes whose body is pseudo-random from `seed`, so two
 * seeds make two different files and the body does not compress.
 */
export function makePe(size: number, seed: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(Math.max(size, BODY_AT + 16));
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0x5a4d, true);
  view.setUint32(0x3c, HEADER_AT, true);
  view.setUint32(HEADER_AT, 0x0000_4550, true);
  view.setUint16(OPTIONAL_AT, 0x20b, true);
  let state = (seed * 2_654_435_761) >>> 0 || 1;
  for (let at = BODY_AT; at < bytes.length; at++) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    bytes[at] = state & 0xff;
  }
  return bytes;
}

/**
 * The file as Authenticode signs it: the same bytes, the checksum changed, the security directory
 * pointing at a certificate table of 64 bytes added after the file, padded to a multiple of 8.
 */
export function signPe(pe: Uint8Array): Uint8Array<ArrayBuffer> {
  const start = Math.ceil(pe.length / 8) * 8;
  const signed = new Uint8Array(start + 64);
  signed.set(pe);
  signed.fill(0x30, start);
  const view = new DataView(signed.buffer);
  view.setUint32(CHECKSUM_AT, 0xdead_beef, true);
  view.setUint32(SECURITY_AT, start, true);
  view.setUint32(SECURITY_AT + 4, 64, true);
  return signed;
}

/**
 * True when a file carries the certificate table `signPe` adds.
 */
export function isSignedPe(file: Uint8Array): boolean {
  if (file.length < SECURITY_AT + 8) return false;
  return new DataView(file.buffer, file.byteOffset, file.byteLength).getUint32(
    SECURITY_AT + 4,
    true,
  ) !== 0;
}

/**
 * How the fake misbehaves. Every field is optional; with none it is a service that works.
 */
export interface FakeSignPathOptions {
  /**
   * The token it accepts.
   */
  readonly token?: string;
  /**
   * The statuses it reports on each look at the request, the last one repeating. A final status
   * is one of Completed, Denied, Failed and Canceled. Default: InProgress, then Completed.
   */
  readonly statuses?: readonly string[];
  /**
   * Answers the submit with this status and body instead of accepting it.
   */
  readonly submitRefusal?: { readonly status: number; readonly body: string };
  /**
   * Answers the first calls with 503 this many times before it works.
   */
  readonly busyCalls?: number;
  /**
   * The Location header of the submit's answer, when it should not be the request's address.
   */
  readonly location?: string;
  /**
   * The signedArtifactLink of the completed request, when it should not be the right one.
   */
  readonly artifactLink?: string | null;
  /**
   * Replaces the body of a look at the request.
   */
  readonly statusBody?: string;
  /**
   * Builds the signed zip from what was submitted and what signing it would make; the default
   * zips the signed files.
   */
  readonly signedZip?: (
    submitted: readonly ZipEntry[],
    signed: readonly ZipEntry[],
  ) => Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>;
  /**
   * Fails the named call with a network error: the first connection that is made.
   */
  readonly networkError?: "submit" | "status" | "download";
  /**
   * Never answers the named call until it is aborted.
   */
  readonly hang?: "submit" | "status" | "download";
  /**
   * Declares a download this long.
   */
  readonly downloadLength?: number;
}

/**
 * What the fake saw of a request.
 */
export interface SeenRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly redirect: string | undefined;
  readonly form?: Readonly<Record<string, string>>;
  readonly artifact?: Uint8Array<ArrayBuffer>;
}

/**
 * The fake: the `fetch` to give the adapter, and every request it saw.
 */
export interface FakeSignPath {
  readonly send: typeof fetch;
  readonly requests: SeenRequest[];
}

/**
 * Turns a request's headers, however they were given, into a plain record with lowercase names.
 */
function plainHeaders(given: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  new Headers(given).forEach((value, name) => {
    result[name.toLowerCase()] = value;
  });
  return result;
}

/**
 * Waits for the request's abort signal, then rejects as `fetch` does for a timeout.
 */
function untilAborted(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * Reads the form a submit carried into plain strings and the artifact's bytes.
 */
async function readForm(
  body: BodyInit | null | undefined,
): Promise<{ form: Record<string, string>; artifact: Uint8Array<ArrayBuffer> | undefined }> {
  const form: Record<string, string> = {};
  let artifact: Uint8Array<ArrayBuffer> | undefined;
  if (body instanceof FormData) {
    for (const [name, value] of body.entries()) {
      if (typeof value === "string") form[name] = value;
      else artifact = new Uint8Array(await value.arrayBuffer());
    }
  }
  return { form, artifact };
}

/**
 * Makes a fake SignPath. Its one request is `FAKE_REQUEST` in `FAKE_ORGANIZATION`.
 */
export function fakeSignPath(options: FakeSignPathOptions = {}): FakeSignPath {
  // The fake keeps the state of its one request: what was submitted, the looks taken and the failures done.
  const requests: SeenRequest[] = [];
  const token = options.token ?? FAKE_TOKEN;
  const statuses = options.statuses ?? ["InProgress", "Completed"];
  const base = `https://app.signpath.io/Api/v1/${FAKE_ORGANIZATION}`;
  let looks = 0;
  let busy = options.busyCalls ?? 0;
  let submitted: ZipEntry[] = [];
  const failures = new Set<string>();

  const send = async (
    input: RequestInfo | URL,
    requestOptions?: RequestInit,
  ): Promise<Response> => {
    // Record the request, then let the knobs decide how this call goes wrong, or right.
    const url = new URL(input instanceof Request ? input.url : input);
    const method = requestOptions?.method ?? "GET";
    const headers = plainHeaders(requestOptions?.headers);
    const { form, artifact } = await readForm(requestOptions?.body);
    requests.push({
      method,
      url: url.href,
      headers,
      redirect: requestOptions?.redirect,
      ...(artifact === undefined ? {} : { form, artifact }),
    });
    const kind = url.pathname.endsWith("/SubmitWithArtifact")
      ? "submit"
      : url.pathname.endsWith("/SignedArtifact")
      ? "download"
      : "status";
    if (options.hang === kind) return await untilAborted(requestOptions?.signal);
    if (options.networkError === kind && !failures.has(kind)) {
      failures.add(kind);
      throw new TypeError("error sending request");
    }
    if (busy > 0) {
      busy--;
      return new Response("busy", { status: 503 });
    }
    if (headers["authorization"] !== `Bearer ${token}`) {
      return new Response(`bad token ${headers["authorization"] ?? ""}`, { status: 401 });
    }
    if (kind === "submit") {
      if (options.submitRefusal !== undefined) {
        return new Response(options.submitRefusal.body, { status: options.submitRefusal.status });
      }
      submitted = artifact === undefined ? [] : await readZip(artifact, {
        maxEntries: 16,
        maxEntryBytes: 1 << 28,
        maxTotalBytes: 1 << 29,
      });
      return new Response(null, {
        status: 201,
        headers: { Location: options.location ?? `${base}/SigningRequests/${FAKE_REQUEST}` },
      });
    }
    if (kind === "status") {
      const status = statuses[Math.min(looks++, statuses.length - 1)] ?? "Completed";
      const final = ["Completed", "Denied", "Failed", "Canceled"].includes(status);
      const link = options.artifactLink === undefined
        ? `${base}/SigningRequests/${FAKE_REQUEST}/SignedArtifact`
        : options.artifactLink;
      return new Response(
        options.statusBody ?? JSON.stringify({
          status,
          isFinalStatus: final,
          workflowStatus: status,
          signedArtifactLink: status === "Completed" ? link : null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    const signed = submitted.map((entry) => ({ name: entry.name, content: signPe(entry.content) }));
    const zip = options.signedZip === undefined
      ? await zipArchive(signed)
      : await options.signedZip(submitted, signed);
    const length = String(options.downloadLength ?? zip.length);
    return new Response(zip, { status: 200, headers: { "Content-Length": length } });
  };
  return { send, requests };
}
