/**
 * @module
 * The SignPath adapter of the signing provider interface (ADR-0346): the only file that knows
 * SignPath's REST API. It zips the build's files, submits the zip as one signing request
 * (`POST /v1/{organization}/SigningRequests/SubmitWithArtifact`), waits while the request is
 * approved and signed (`GET /SigningRequests/{id}` until `isFinalStatus`), downloads the signed zip
 * (`GET /SigningRequests/{id}/SignedArtifact`), checks it, and puts the signed files in place of
 * the unsigned ones. One zip makes one request, so one approval covers both files.
 *
 * What it refuses, in plain words and with typed errors:
 *
 * - an address SignPath hands back that is not under its own organization's signing requests, so
 *   a reply can never send the token somewhere else;
 * - a redirect, an answer that is not JSON of the expected shape, an answer or a download over its
 *   size limit, and a wait past the time the owner allowed;
 * - a signed zip that holds anything but the files sent, a file that is not the file sent with a
 *   signature added (see `signedFileProblem`), or one with a bad checksum, so a tampered download
 *   never reaches the build folder.
 *
 * The token is sent only as the bearer header to SignPath's own address, and is removed from
 * everything the adapter reports. The adapter reads nothing from the environment; its settings
 * come from `tools/signPathSettings.ts`, and its network, clock and printing can be replaced in
 * tests.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Task as package:windows
 *   participant Adapter as SignPath adapter
 *   participant API as app.signpath.io
 *   participant Approver as approver
 *   Task->>Adapter: sign(notorious.exe, notorious.dll)
 *   Adapter->>Adapter: zip the two files
 *   Adapter->>API: SubmitWithArtifact (bearer token)
 *   API-->>Adapter: 201 and the request's address
 *   API->>Approver: waiting for approval
 *   Approver-->>API: approved
 *   loop until isFinalStatus
 *     Adapter->>API: GET the request
 *   end
 *   Adapter->>API: GET SignedArtifact
 *   API-->>Adapter: the signed zip
 *   Adapter->>Adapter: check names, bytes and checksums
 *   Adapter->>Task: signed files in place, to be verified
 * ```
 */
import { encodeHex } from "@std/encoding/hex";
import { boolean, checkJson, fieldsOf, nullable, optional, text } from "@notorious/validation";
import {
  ArgumentError,
  FormatError,
  InvalidOperationError,
  IOError,
  LimitExceededError,
  NotFoundError,
  TimeoutError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import type { SigningJob, SigningProvider } from "./signingProvider.ts";
import type { SignPathSettings } from "./signPathSettings.ts";
import { bundleUnsigned, installSigned, MAX_SIGNED_BUNDLE_BYTES } from "./signPathBundle.ts";
import { printLine } from "./terminal.ts";

/**
 * SignPath's REST API address, the one host the task may reach (`--allow-net=app.signpath.io`).
 */
export const SIGNPATH_API_ADDRESS = "https://app.signpath.io/Api";

/**
 * The name the unsigned zip is uploaded under.
 */
export const UPLOAD_NAME = "notorious-unsigned.zip";

/**
 * How long one call may take, in seconds: the upload and the download carry hundreds of
 * megabytes, a status call carries a few bytes.
 */
const TRANSFER_SECONDS = 1800;
const STATUS_SECONDS = 60;

/**
 * How many times a busy answer (429 or 503) or a status call that could not connect is tried
 * again before the adapter gives up.
 */
const MAX_ATTEMPTS = 4;

/**
 * The longest part of an answer from SignPath kept in an error message, in characters.
 */
const MAX_REPORTED_ANSWER = 200;

/**
 * What the adapter takes from outside, so tests can replace the network, the clock and the
 * printing.
 */
export interface SignPathOptions {
  /**
   * Sends a request; the platform's `fetch` when not given.
   */
  readonly fetch?: typeof fetch;
  /**
   * The REST API's address; SignPath's own when not given. Tests give a local one.
   */
  readonly apiAddress?: string;
  /**
   * Waits for some milliseconds; a timer when not given.
   */
  readonly sleep?: (milliseconds: number) => Promise<void>;
  /**
   * The time now in milliseconds; the clock when not given.
   */
  readonly now?: () => number;
  /**
   * The milliseconds between two looks at a request; five seconds when not given.
   */
  readonly pollMilliseconds?: number;
  /**
   * Prints a line of progress; the terminal when not given.
   */
  readonly report?: (line: string) => void;
}

/**
 * The adapter's options with every default filled in.
 */
interface Resolved {
  readonly send: typeof fetch;
  readonly root: URL;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly now: () => number;
  readonly pollMilliseconds: number;
  readonly report: (line: string) => void;
}

/**
 * A signing request as SignPath describes it. Other fields are left unread.
 */
const SIGNING_REQUEST = fieldsOf({
  status: text({ max: 64 }),
  isFinalStatus: boolean(),
  workflowStatus: optional(text({ max: 64 })),
  signedArtifactLink: optional(nullable(text({ max: 2048 }))),
});

/**
 * A GUID, as SignPath names a signing request.
 */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fills in the options and checks the address: https, a host and a path, no credentials.
 */
function resolve(options: SignPathOptions, organizationId: string): Resolved {
  const root = new URL(`${options.apiAddress ?? SIGNPATH_API_ADDRESS}/v1/${organizationId}/`);
  if (root.protocol !== "https:" || root.username !== "" || root.password !== "") {
    throw new ArgumentError({ message: "the SignPath address must be https with no credentials" });
  }
  return {
    send: options.fetch ?? fetch,
    root,
    sleep: options.sleep ??
      ((milliseconds) => new Promise((done) => setTimeout(done, milliseconds))),
    now: options.now ?? (() => Date.now()),
    pollMilliseconds: options.pollMilliseconds ?? 5000,
    report: options.report ?? printLine,
  };
}

/**
 * An address SignPath handed back, checked to be under this organization's signing requests: the
 * same host, no credentials or query, and a path of one request, or of its signed artifact. Throws
 * on anything else, so a reply cannot make the adapter send the token elsewhere.
 */
export function trustedAddress(
  given: string,
  root: URL,
  kind: "request" | "artifact",
  requestId?: string,
): URL {
  let url: URL;
  try {
    url = new URL(given, root);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new FormatError({
      message: "SignPath returned an address that is not one",
      cause: error,
    });
  }
  const base = `${root.pathname}SigningRequests/`.toLowerCase();
  const path = url.pathname.toLowerCase();
  const rest = path.startsWith(base) ? path.slice(base.length) : "";
  const [id, tail, ...more] = rest.split("/");
  const shapeOk = more.length === 0 && GUID.test(id ?? "") &&
    (kind === "request" ? tail === undefined : tail === "signedartifact");
  const sameRequest = requestId === undefined || id === requestId.toLowerCase();
  const plain = url.origin === root.origin && url.username === "" && url.password === "" &&
    url.search === "" && url.hash === "";
  if (!plain || !shapeOk || !sameRequest) {
    throw new FormatError({ message: "SignPath returned an address outside its signing requests" });
  }
  return url;
}

/**
 * An answer's text with the secrets taken out, the control characters turned to spaces and the
 * length cut.
 */
export function reportedAnswer(answer: string, secrets: readonly string[]): string {
  const hidden = secrets.reduce(
    (text, secret) => (secret === "" ? text : text.split(secret).join("***")),
    answer,
  );
  const plain = [...hidden].map((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f ? " " : character;
  }).join("").trim();
  return plain.length > MAX_REPORTED_ANSWER ? `${plain.slice(0, MAX_REPORTED_ANSWER)}...` : plain;
}

/**
 * The typed error for an answer that is not a success. The words say what to check; the token is
 * never in them.
 */
export function refusalFor(status: number, answer: string, secrets: readonly string[]): Error {
  // What SignPath said is cleaned, cut and stripped of the token before it joins a message.
  const said = reportedAnswer(answer, secrets);
  const detail = said === "" ? "" : ` SignPath said: ${said}`;
  if (status === 401 || status === 403) {
    return new UnauthorizedError({
      message:
        `SignPath refused the request (HTTP ${status}): check SIGNPATH_API_TOKEN, and that ` +
        `its user may submit to the signing policy.${detail}`,
    });
  }
  if (status === 404) {
    return new NotFoundError({
      message: "SignPath does not know the organization, project, signing policy or request " +
        "(HTTP 404): check SIGNPATH_ORGANIZATION_ID, SIGNPATH_PROJECT_SLUG and " +
        `SIGNPATH_SIGNING_POLICY_SLUG.${detail}`,
    });
  }
  if (status === 413) {
    return new LimitExceededError({
      message: `SignPath refused the zip as too large (HTTP 413).${detail}`,
    });
  }
  if (status === 400 || status === 409 || status === 422) {
    return new ArgumentError({
      message: `SignPath refused the signing request (HTTP ${status}).${detail}`,
    });
  }
  return new IOError({ message: `SignPath answered with HTTP ${status}.${detail}` });
}

/**
 * Sends one request to SignPath with the token, no redirects and a time limit, and tries again
 * after a busy answer (429 or 503). A network failure is tried again only when `again` is true,
 * as for a status call; a submit that failed to connect is not repeated, since it may have been
 * received. Answers the response when it is a success. Throws the typed error for any other, and
 * a `TimeoutError` when the deadline passes or one call runs out of time.
 */
async function call(
  api: Resolved,
  settings: SignPathSettings,
  address: URL,
  request: RequestInit,
  limits: { readonly seconds: number; readonly deadline: number; readonly again: boolean },
): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set("Authorization", `Bearer ${settings.apiToken}`);
  // Each pass is one try; only a busy answer, or a status call that could not connect, goes round.
  for (let attempt = 1;; attempt++) {
    const remaining = limits.deadline - api.now();
    if (remaining <= 0) throw deadlineError(settings);
    const signal = AbortSignal.timeout(Math.min(limits.seconds * 1000, remaining));
    try {
      const response = await api.send(address, { ...request, headers, redirect: "error", signal });
      if (response.ok) return response;
      const busy = response.status === 429 || response.status === 503;
      const answer = await response.text();
      if (!busy || attempt >= MAX_ATTEMPTS) {
        throw refusalFor(response.status, answer, [settings.apiToken]);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new TimeoutError({
          message: "a call to SignPath did not finish in time",
          cause: error,
        });
      }
      if (!(error instanceof TypeError)) throw error;
      if (!limits.again || attempt >= MAX_ATTEMPTS) {
        throw new IOError({
          message: "SignPath could not be reached, or redirected the call, which is refused",
          cause: error,
        });
      }
    }
    await api.sleep(Math.min(api.pollMilliseconds, 1000 * attempt));
  }
}

/**
 * The error for a wait that ran past the time the owner allowed. It says the request is still
 * open at SignPath, since the adapter cannot cancel it.
 */
function deadlineError(settings: SignPathSettings): TimeoutError {
  return new TimeoutError({
    message: `SignPath did not finish within ${settings.timeoutSeconds} seconds ` +
      "(SIGNPATH_TIMEOUT_SECONDS); the request is still open there, so approve or cancel it in SignPath",
  });
}

/**
 * Reads a response body of at most `max` bytes. Throws a `LimitExceededError` as soon as the
 * declared length, or the bytes that arrive, pass the limit, so an answer cannot fill the memory.
 */
export async function readLimited(
  response: Response,
  max: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(response.headers.get("Content-Length") ?? "0");
  if (declared > max) {
    throw new LimitExceededError({ message: `SignPath's answer is larger than ${max} bytes` });
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.length;
    if (total > max) {
      throw new LimitExceededError({ message: `SignPath's answer is larger than ${max} bytes` });
    }
    chunks.push(chunk);
  }
  const whole = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
}

/**
 * Submits the zip as one signing request and answers the address of the request, checked to be
 * under this organization's signing requests.
 */
async function submit(
  api: Resolved,
  settings: SignPathSettings,
  bundle: Uint8Array<ArrayBuffer>,
  label: string,
  deadline: number,
): Promise<URL> {
  // The hash lets the approver compare what SignPath shows with the build on this machine.
  const hash = encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bundle)));
  const form = new FormData();
  form.set("projectSlug", settings.projectSlug);
  form.set("signingPolicySlug", settings.signingPolicySlug);
  if (settings.artifactConfigurationSlug !== undefined) {
    form.set("artifactConfigurationSlug", settings.artifactConfigurationSlug);
  }
  form.set("description", `${label}; unsigned zip SHA-256 ${hash}`);
  form.set("artifact", new Blob([bundle], { type: "application/zip" }), UPLOAD_NAME);
  const address = new URL("SigningRequests/SubmitWithArtifact", api.root);
  const response = await call(api, settings, address, { method: "POST", body: form }, {
    seconds: TRANSFER_SECONDS,
    deadline,
    again: false,
  });
  await response.body?.cancel();
  const location = response.headers.get("Location");
  if (response.status !== 201 || location === null) {
    throw new FormatError({ message: "SignPath did not answer a submit with 201 and an address" });
  }
  return trustedAddress(location, api.root, "request");
}

/**
 * The id of a signing request: the last part of its address.
 */
function requestIdOf(address: URL): string {
  return address.pathname.split("/").filter((part) => part !== "").pop() ?? "";
}

/**
 * How a request that ended without a signed file is told to the person.
 */
function endedError(status: string, workflow: string | undefined, id: string): Error {
  const why = status === "Denied"
    ? "an approver denied it"
    : status === "Canceled"
    ? "it was canceled in SignPath"
    : `SignPath could not sign it (${reportedAnswer(workflow ?? status, [])})`;
  return new InvalidOperationError({
    message: `SignPath signing request ${id} ended as ${reportedAnswer(status, [])}: ${why}`,
  });
}

/**
 * Looks at the request every poll interval until SignPath says it has a final status. Answers the
 * address of the signed zip when it completed, and throws when it was denied, failed or was
 * canceled, or when the deadline passes. Prints each new status once.
 */
async function waitForSigning(
  api: Resolved,
  settings: SignPathSettings,
  address: URL,
  deadline: number,
): Promise<URL> {
  const id = requestIdOf(address);
  let last = "";
  // Each pass looks once; the deadline is checked inside `call`, so a stuck request ends here.
  for (;;) {
    const response = await call(api, settings, address, { method: "GET" }, {
      seconds: STATUS_SECONDS,
      deadline,
      again: true,
    });
    const body = new TextDecoder().decode(await readLimited(response, 64 * 1024));
    const read = checkJson(SIGNING_REQUEST, body, "the signing request");
    if (!read.ok) throw new FormatError({ message: "SignPath's answer is not a signing request" });
    const { status, isFinalStatus, workflowStatus, signedArtifactLink } = read.value;
    if (status !== last) {
      api.report(`SignPath signing request ${id}: ${reportedAnswer(status, [])}`);
      last = status;
    }
    if (isFinalStatus) {
      if (status !== "Completed") throw endedError(status, workflowStatus, id);
      if (signedArtifactLink === undefined || signedArtifactLink === null) {
        throw new FormatError({ message: "SignPath completed the request without a signed file" });
      }
      return trustedAddress(signedArtifactLink, api.root, "artifact", id);
    }
    await api.sleep(api.pollMilliseconds);
  }
}

/**
 * Signs the job's files through SignPath: zips them, submits the zip, waits, downloads the signed
 * zip and puts the signed files in place.
 */
async function signWithSignPath(
  settings: SignPathSettings,
  api: Resolved,
  job: SigningJob,
): Promise<void> {
  const deadline = api.now() + settings.timeoutSeconds * 1000;
  const bundle = await bundleUnsigned(job.buildFolder, job.files);
  api.report(`Submitting ${job.files.join(" and ")} to SignPath (${bundle.length} bytes).`);
  const address = await submit(api, settings, bundle, job.label, deadline);
  api.report(
    `Submitted signing request ${requestIdOf(address)}. If the signing policy needs approval, ` +
      "an approver must approve it in SignPath; this waits for up to " +
      `${settings.timeoutSeconds} seconds.`,
  );
  const artifact = await waitForSigning(api, settings, address, deadline);
  const response = await call(api, settings, artifact, { method: "GET" }, {
    seconds: TRANSFER_SECONDS,
    deadline,
    again: true,
  });
  const signed = await readLimited(response, MAX_SIGNED_BUNDLE_BYTES);
  await installSigned(signed, job.buildFolder, job.scratchFolder, job.files);
}

/**
 * The SignPath adapter of the signing provider interface. The token is in `secrets`, so the
 * caller removes it from anything it reports.
 */
export function signPathProvider(
  settings: SignPathSettings,
  options: SignPathOptions = {},
): SigningProvider {
  const api = resolve(options, settings.organizationId);
  return {
    name: "signpath",
    description:
      `SignPath (project ${settings.projectSlug}, signing policy ${settings.signingPolicySlug})`,
    secrets: [settings.apiToken],
    sign: (job) => signWithSignPath(settings, api, job),
  };
}
