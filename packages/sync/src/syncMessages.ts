/**
 * @module
 * The sync worker's messages (#1423): the shell host starts one sync worker per vault and backend,
 * fenced to that vault's folder, its record folder in the app data folder and the backend's one
 * host, and talks to it with these. Every message is read through its schema before it is used,
 * the key and the backend's secrets travel only in `sync.start` and are never put in a reply, a
 * status or a log, and a failure is answered with its typed error, whose words never hold them.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Host as Shell host
 *   participant Worker as Sync worker
 *   participant Backend as Bucket or WebDAV server
 *   Host->>Worker: sync.start (vault folder, record folder, backend, key)
 *   Worker-->>Host: sync.started
 *   Worker->>Backend: probe, list, create, read
 *   Worker-->>Host: sync.status (syncing, synced, offline, refused)
 *   Host->>Worker: sync.run (push after a save, full on demand)
 *   Worker-->>Host: sync.ran (the status after the pass)
 *   Host->>Worker: sync.stop
 *   Worker-->>Host: sync.stopped
 * ```
 */
import { errorReply } from "@notorious/protocol";
import type { OpenStorage, VaultStorage } from "@notorious/storage";
import {
  bytes,
  check,
  type Infer,
  literal,
  number,
  object,
  oneOf,
  optional,
  ownField,
  text,
} from "@notorious/validation";
import {
  DisposedError,
  InvalidOperationError,
  toNotoriousError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { SYNC_BACKEND, type SyncBackend } from "./backends.ts";
import { SYNC_KEY_BYTES, SyncKey } from "./syncKey.ts";
import { SYNC_STATUS, type SyncStatus } from "./syncStatus.ts";
import { SYNC_TIMING, VaultSync } from "./vaultSync.ts";
import { NO_WARDEN, PortWarden } from "./syncWarden.ts";

const MESSAGE_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });
const FOLDER = text({ min: 1, max: 4096 });
const MILLISECONDS = number({ min: 1, max: 86_400_000, whole: true });

/**
 * Starts syncing a vault: where it is, where this device keeps its record, the backend and the
 * vault's sync key. The timing is the default's unless given (tests give shorter ones).
 */
export const SYNC_START = object({
  type: literal("sync.start"),
  id: MESSAGE_ID,
  vault: FOLDER,
  records: FOLDER,
  backend: SYNC_BACKEND,
  key: bytes({ min: SYNC_KEY_BYTES, max: SYNC_KEY_BYTES }),
  timing: optional(object({
    fullEveryMs: MILLISECONDS,
    pushEveryMs: MILLISECONDS,
    retryFirstMs: MILLISECONDS,
    retryMostMs: MILLISECONDS,
  })),
});

/**
 * Runs a pass as soon as the one running ends: a push after the vault saved, a full pass on
 * demand. Answered with the status after it.
 */
export const SYNC_RUN = object({
  type: literal("sync.run"),
  id: MESSAGE_ID,
  kind: oneOf(["full", "push"], "A pass's kind"),
});

/**
 * Stops syncing once the pass running ends.
 */
export const SYNC_STOP = object({ type: literal("sync.stop"), id: MESSAGE_ID });

/**
 * A status the worker tells with no id, as the host reads it.
 */
export const SYNC_STATUS_NOTICE = object({ type: literal("sync.status"), status: SYNC_STATUS });

/**
 * The worker's answer to `sync.run`, as the host reads it.
 */
export const SYNC_RAN = object({ type: literal("sync.ran"), id: MESSAGE_ID, status: SYNC_STATUS });

/**
 * A start message, read.
 */
export type SyncStart = Infer<typeof SYNC_START>;

/**
 * What the worker posts: replies carrying a message's id, and statuses carrying none.
 */
export type SyncReply =
  | { readonly type: "sync.started"; readonly id: number }
  | { readonly type: "sync.ran"; readonly id: number; readonly status: SyncStatus }
  | { readonly type: "sync.stopped"; readonly id: number }
  | { readonly type: "sync.status"; readonly status: SyncStatus }
  | ReturnType<typeof errorReply>;

/**
 * How the worker reaches the disk and the backend; the worker passes the real ones, the tests
 * their own.
 */
export interface SyncOpeners {
  /**
   * Opens the vault folder at a path.
   */
  readonly openVault: (folder: string) => Promise<OpenStorage>;
  /**
   * Opens, making it when it is not there, the record folder at a path.
   */
  readonly openRecords: (folder: string) => Promise<VaultStorage>;
  /**
   * Opens a backend through its adapter, fenced to its host.
   */
  readonly openBackend: (backend: SyncBackend) => Promise<VaultStorage>;
}

/**
 * The sync worker's one vault: started by `sync.start`, and then run and stopped.
 */
export class SyncWorkerState {
  readonly #openers: SyncOpeners;
  readonly #post: (reply: SyncReply) => void;
  #sync: VaultSync | null = null;
  #warden: PortWarden | null = null;
  #starting = false;

  constructor(openers: SyncOpeners, post: (reply: SyncReply) => void) {
    this.#openers = openers;
    this.#post = post;
  }

  /**
   * Offers a message to the worker: answers false when it is not one of its own, and otherwise
   * reads it through its schema, acts on it and posts the reply. A message that does not read is
   * refused by the field at fault, never by its value, so no part of a key or a secret rides along.
   * A start carries, as its one port, the vault worker's end of the port its warden asks on
   * (ADR-0444); a start with none syncs with `NO_WARDEN`, removing nothing.
   */
  handle(data: unknown, ports: readonly MessagePort[] = []): boolean {
    const type = ownField(data, "type");
    if (type === "sync.start") {
      const start = check(SYNC_START, data, type);
      if (start.ok) this.#settle(start.value.id, this.#start(start.value, ports[0] ?? null));
      else this.#refuse(start.problem.path);
    } else if (type === "sync.run") {
      const run = check(SYNC_RUN, data, type);
      if (run.ok) this.#settle(run.value.id, this.#run(run.value));
      else this.#refuse(run.problem.path);
    } else if (type === "sync.stop") {
      const stop = check(SYNC_STOP, data, type);
      if (stop.ok) this.#settle(stop.value.id, this.#stop(stop.value));
      else this.#refuse(stop.problem.path);
    } else {
      return false;
    }
    return true;
  }

  #refuse(field: string): void {
    this.#post(errorReply(null, "invalid_message", field));
  }

  /**
   * Posts the reply `acting` answers, or the typed error it failed with.
   */
  #settle(id: number, acting: Promise<SyncReply>): void {
    acting.then(
      (reply) => this.#post(reply),
      (error: unknown) => {
        const typed = toNotoriousError(error, "core");
        this.#post(errorReply(id, "handler_failed", typed.message, typed));
      },
    );
  }

  async #start(start: SyncStart, port: MessagePort | null): Promise<SyncReply> {
    if (this.#sync !== null || this.#starting) {
      throw new InvalidOperationError({ message: "this sync worker is already syncing a vault" });
    }
    this.#starting = true;
    let sync: VaultSync;
    const warden = port === null ? null : new PortWarden(port);
    this.#warden = warden;
    try {
      const key = await SyncKey.from(start.key);
      const local = await this.#openers.openVault(start.vault);
      const records = await this.#openers.openRecords(start.records);
      sync = new VaultSync({
        local,
        records,
        key,
        openRemote: () => this.#openers.openBackend(start.backend),
        warden: warden ?? NO_WARDEN,
        timing: start.timing ?? SYNC_TIMING,
        onStatus: (status) => this.#post({ type: "sync.status", status }),
      });
    } finally {
      this.#starting = false;
    }
    this.#sync = sync;
    // The first pass runs on its own; its statuses are posted as it goes.
    sync.start().catch((error: unknown) => loggedFallback(error, null, "core", DisposedError));
    return { type: "sync.started", id: start.id };
  }

  async #run(run: Infer<typeof SYNC_RUN>): Promise<SyncReply> {
    if (this.#sync === null) {
      throw new InvalidOperationError({ message: "sync.run came before sync.start" });
    }
    return { type: "sync.ran", id: run.id, status: await this.#sync.run(run.kind) };
  }

  async #stop(stop: Infer<typeof SYNC_STOP>): Promise<SyncReply> {
    await this.#sync?.stop();
    this.#warden?.close();
    return { type: "sync.stopped", id: stop.id };
  }
}
