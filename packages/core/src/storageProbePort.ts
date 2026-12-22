/**
 * @module
 * What the core needs to test a storage backend (#1424, ADR-0333), and the prober of a core that
 * has none. A test reaches the network, which the core worker may not: the shell host starts a
 * probe worker for each test, fenced to the backend's one host and port and nothing else
 * (apps/desktop/storageProbeThread.ts), and the core reaches it through the host
 * (coreService.ts). A core with no host to ask uses NO_STORAGE_PROBER, which answers every test
 * offline with one sentence.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: credentials from Credential Manager"] -->|"storage.probe"| HOST["Shell host"]
 *   HOST -->|"start, net: the backend's host:port only"| WORKER["Probe worker"]
 *   WORKER -->|"create a probe file twice"| BACKEND["The person's bucket or WebDAV folder"]
 *   WORKER -->|"ok, or offline or refused with one sentence"| HOST
 *   HOST --> CORE
 * ```
 */
import {
  messageText,
  STORAGE_PROBE_OUTCOME,
  STORAGE_PROBE_TIMEOUT_MS,
  type StorageProbe,
  type StorageProbeOutcome,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The reason a test that could not be made at all is given.
 */
export const PROBE_UNREACHABLE = "Notorious could not reach the backend from this computer.";

/**
 * The outcome of a test that could not be made at all.
 */
const UNREACHABLE: StorageProbeOutcome = { ok: false, state: "offline", reason: PROBE_UNREACHABLE };

/**
 * Where the core's backend tests go: whether a backend can be reached from here, and one test,
 * answered with its outcome. A test never rejects.
 */
export interface StorageProber {
  readonly available: boolean;
  probe(backend: StorageProbe, timeoutMs?: number): Promise<StorageProbeOutcome>;
}

/**
 * The prober of a core with no host to ask: never available, and every test answered offline.
 */
export const NO_STORAGE_PROBER: StorageProber = {
  available: false,
  probe: () => Promise.resolve(UNREACHABLE),
};

/**
 * Reads an outcome the host answered. The host is a different thread, so what it sends is read
 * like any input: an outcome that does not read is the backend being unreachable, and a reason is
 * cut to one sentence's length with the characters a person cannot see taken out.
 */
export function readProbeOutcome(value: unknown): StorageProbeOutcome {
  const read = check(STORAGE_PROBE_OUTCOME, value);
  if (!read.ok) return UNREACHABLE;
  if (read.value.ok) return { ok: true, state: null, reason: null };
  const reason = messageText(read.value.reason ?? "", 300);
  return {
    ok: false,
    state: read.value.state ?? "offline",
    reason: reason === "" ? PROBE_UNREACHABLE : reason,
  };
}

/**
 * How long the core waits for one test.
 */
export const PROBE_TIMEOUT_MS = STORAGE_PROBE_TIMEOUT_MS;
