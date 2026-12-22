/**
 * @module
 * What the page can tell apart about a lost connection today (#1711 lane, ADR-0319), as the one
 * banner under the title bar says it. Three losses are kept apart because each has its own truth:
 *
 * - `restarting`: the host's watchdog is starting the core again (`CoreRecoveryState`
 *   "restarting"); requests wait in the host and the page carries on.
 * - `core`: the page's events calls to the core went unanswered (`Bridge.connected` false), so the
 *   board is read-only (`core_disconnected`); the bridge keeps asking on its own.
 * - `sync`: a storage backend of the open vault reports it could not be reached (`offline`, in
 *   the app snapshot's `storage`); the core tries it again on its own, and the vault on this
 *   device keeps every change meanwhile.
 *
 * When several hold at once the one nearest the person's work wins: a restarting core explains a
 * silent one, and either explains a sync that cannot be reached. A backend the person paused or
 * one that refused is no lost connection: they are the Storage page's to say.
 *
 * ```mermaid
 * flowchart TD
 *   FACTS["coreRestarting, coreConnected, storage"] --> R{"restarting?"}
 *   R -->|"yes"| RESTARTING["restarting"]
 *   R -->|"no"| C{"core answering?"}
 *   C -->|"no"| CORE["core"]
 *   C -->|"yes"| S{"a backend offline?"}
 *   S -->|"yes"| SYNC["sync"]
 *   S -->|"no"| NONE["no banner"]
 * ```
 */
/**
 * A loss of connection the banner says.
 */
export type ConnectionLoss = "restarting" | "core" | "sync";

/**
 * The losses, most pressing first.
 */
export const CONNECTION_LOSSES: readonly ConnectionLoss[] = Object.freeze(
  ["restarting", "core", "sync"] as const,
);

/**
 * What the loss is decided from.
 */
export interface ConnectionFacts {
  /**
   * Whether the core answers the page (`Bridge.connected`).
   */
  readonly coreConnected: boolean;
  /**
   * Whether the host's watchdog says the core is restarting.
   */
  readonly coreRestarting: boolean;
  /**
   * The open vault's storage (`StorageView`), null with no vault open, absent from an older core;
   * read defensively, so anything else says nothing is offline.
   */
  readonly storage: unknown;
}

/**
 * Whether `value` is an object a field can be read from.
 */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/**
 * Whether a storage backend of the vault could not be reached. Anything that is not a storage view
 * (an older core's none, a page given a hostile value) says nothing is offline.
 */
export function syncOffline(storage: unknown): boolean {
  const backends = isRecord(storage) ? Reflect.get(storage, "backends") : null;
  if (!Array.isArray(backends)) return false;
  return backends.some((backend) => {
    const status = isRecord(backend) ? Reflect.get(backend, "status") : null;
    return isRecord(status) && Reflect.get(status, "state") === "offline";
  });
}

/**
 * The loss to say now, or null while everything answers.
 */
export function connectionLoss(facts: ConnectionFacts): ConnectionLoss | null {
  if (facts.coreRestarting) return "restarting";
  if (!facts.coreConnected) return "core";
  return syncOffline(facts.storage) ? "sync" : null;
}
