/**
 * @module
 * Testing a storage backend (#1424, ADR-0333), as the probe worker runs it: open the backend the
 * way the sync worker does (`openBackend`, #1423), through its adapter, which checks the address,
 * signs in and writes a probe file twice to see that the backend refuses an overwrite as a vault
 * needs, and answer how it went. Every request goes through a `fetch` that reaches the backend's
 * one host and port and refuses any other address before a byte is sent, on top of the worker's
 * own network permission, so a fault in an adapter cannot send the credentials anywhere else.
 *
 * The answer is reached, or offline (the network or the backend failing for now) or refused (the
 * backend or the address said no), with the reason in one sentence: the adapter's own words, which
 * name what went wrong and never a credential.
 *
 * ```mermaid
 * flowchart LR
 *   MESSAGE["storage.probe: kind, address, bucket, credentials"] --> FENCE{"storageFence: one host:port"}
 *   FENCE -->|"none"| REFUSED["refused: the address's problem"]
 *   FENCE --> OPEN["openBackend: S3 or WebDAV adapter, fenced fetch"]
 *   OPEN -->|"probe file refused twice"| OK["ok"]
 *   OPEN -->|"timeout, network, server failing"| OFFLINE["offline, one sentence"]
 *   OPEN -->|"denied, full, overwrites, endpoint"| REFUSE["refused, one sentence"]
 * ```
 */
import {
  errorReply,
  MAX_STORAGE_REASON,
  messageText,
  readRemoteEndpoint,
  STORAGE_PROBE,
  storageFence,
  type StorageProbe,
  type StorageProbeOutcome,
} from "@notorious/protocol";
import type { Fetcher } from "@notorious/storage/remote";
import { isOffline, openBackend, SYNC_BACKEND } from "@notorious/sync";
import { check, literal, number, object, ownField, read } from "@notorious/validation";
import { NotoriousError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The probe worker's one message: test this backend.
 */
export const STORAGE_PROBE_MESSAGE = object({
  type: literal("storage.probe"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  backend: STORAGE_PROBE,
});

/**
 * What the probe worker answers: the outcome, or an error that holds no part of the backend.
 */
export type StorageProbeReply =
  | { readonly type: "storage.probed"; readonly id: number; readonly outcome: StorageProbeOutcome }
  | ReturnType<typeof errorReply>;

/**
 * What a test that failed in a way none of ours names says.
 */
const UNKNOWN_FAILURE = "Notorious could not reach the backend from this computer.";

/**
 * A backend's settings as its adapter reads them (`SYNC_BACKEND`, #1423): an S3 bucket's
 * endpoint, region, bucket and keys, or a WebDAV folder's address, user name and password. The
 * probe and the sync worker open a backend from the same settings.
 */
export function syncBackend(settings: StorageProbe): unknown {
  return settings.kind === "s3"
    ? {
      kind: "s3",
      options: {
        endpoint: settings.endpoint,
        region: settings.region ?? "",
        bucket: settings.bucket ?? "",
        accessKeyId: settings.user,
        secretAccessKey: settings.secret,
      },
    }
    : {
      kind: "webdav",
      options: { url: settings.endpoint, username: settings.user, password: settings.secret },
    };
}

/**
 * A clause made one sentence for the person: its first letter capitalized, a full stop at its
 * end, no character they cannot see, and no longer than a status shows.
 */
export function oneSentence(clause: string): string {
  const shown = messageText(clause, MAX_STORAGE_REASON - 1);
  if (shown === "") return UNKNOWN_FAILURE;
  const capital = `${shown.charAt(0).toUpperCase()}${shown.slice(1)}`;
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

/**
 * How a failure to open a backend reads: offline for the network or the backend failing for now,
 * which is tried again, and refused for everything that needs the person. A failure that is not
 * one of ours is logged by its kind alone, since its words could hold the request and the
 * credentials in it, and said as the backend being unreachable.
 */
export function probeFailure(error: unknown): StorageProbeOutcome {
  if (!(error instanceof NotoriousError)) {
    const kind = error instanceof Error ? error.name : typeof error;
    logError(
      new UnexpectedError({
        message: "a storage probe failed in a way none of ours names",
        part: "shell",
        context: { kind: kind.slice(0, 40) },
      }),
    );
    return { ok: false, state: "offline", reason: UNKNOWN_FAILURE };
  }
  const state = isOffline(error) ? "offline" : "refused";
  return { ok: false, state, reason: oneSentence(error.message) };
}

/**
 * Tests `backend` through `fetcher`, fenced to its one host, and answers how it went. It never
 * rejects.
 */
export async function probeBackend(
  backend: StorageProbe,
  fetcher: Fetcher = fetch,
): Promise<StorageProbeOutcome> {
  // An address that is no backend's is refused before any request, with the address's problem.
  if (storageFence(backend.kind, backend.endpoint) === null) {
    const read = readRemoteEndpoint(backend.endpoint, { allowPath: backend.kind === "webdav" });
    const reason = "problem" in read ? read.message : "the endpoint is not a web address";
    return { ok: false, state: "refused", reason: oneSentence(reason) };
  }
  try {
    // The sync worker's own opener: the settings read, every request fenced to the backend's
    // host, and the backend's refusal to overwrite probed before anything else is sent.
    await openBackend(read(SYNC_BACKEND, syncBackend(backend), "backend"), { fetcher });
    return { ok: true, state: null, reason: null };
  } catch (error) {
    return probeFailure(error);
  }
}

/**
 * Offers a message to the probe worker: answers false when it is not one of its own, and
 * otherwise tests the backend and posts its outcome. A message that does not read is refused by
 * the field at fault, never by its value, so no credential rides along.
 */
export function handleProbeMessage(
  data: unknown,
  post: (reply: StorageProbeReply) => void,
  fetcher: Fetcher = fetch,
): boolean {
  if (ownField(data, "type") !== "storage.probe") return false;
  const message = check(STORAGE_PROBE_MESSAGE, data, "storage.probe");
  if (!message.ok) {
    post(errorReply(null, "invalid_message", message.problem.path));
    return true;
  }
  const { id, backend } = message.value;
  void probeBackend(backend, fetcher).then((outcome) =>
    post({ type: "storage.probed", id, outcome })
  );
  return true;
}
