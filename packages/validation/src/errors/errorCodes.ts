/**
 * @module
 *
 * The registry of error codes (ADR-0321, ADR-0326, docs/architecture/errors.md). Every
 * `NotoriousError` names one code from here, and the code alone says which part of the app it
 * comes from by default, how bad it is, what the watchdog does about it and the standard class
 * it is raised and read back as, so a code means the same in every layer. A code is declared
 * once, in this file, in the table of its class, and never written as free text anywhere else.
 *
 * The registry is plain constant tables, one for each standard class, and nothing here runs as
 * the module loads. A class reads only its own table (and the tables of the standard classes that
 * extend it), so a script that makes one `FormatError` carries the format codes and no others; the
 * functions that read every table (`errorCodeNames`, `isErrorCode`, `errorDefinition`) are carried
 * only by the code that calls them, which is the core, the workers and the host.
 */

/**
 * What failed: the core, one of its workers, the page or one region of it, the desktop shell,
 * the process, or an agent's request.
 */
export const ERROR_PARTS = [
  "core",
  "board-worker",
  "content-worker",
  "vault-worker",
  "solve-worker",
  "search-worker",
  "history-worker",
  "page",
  "region",
  "shell",
  "process",
  "agent",
] as const;

/**
 * One part of the app an error can come from.
 */
export type ErrorPart = (typeof ERROR_PARTS)[number];

/**
 * How bad an error is: an honest no told to the person or agent (`refusal`), a failure the
 * watchdog recovers from by itself and then shows a banner for (`recoverable`), or one where the
 * person has to act, which shows the crash screen (`fatal`).
 */
export const ERROR_SEVERITIES = ["refusal", "recoverable", "fatal"] as const;

/**
 * How bad one error is.
 */
export type ErrorSeverity = (typeof ERROR_SEVERITIES)[number];

/**
 * What the watchdog does about an error, from nothing to starting the app again.
 */
export const ERROR_RECOVERIES = [
  "none",
  "retry",
  "restart-worker",
  "restart-core",
  "reload-page",
  "restart-app",
] as const;

/**
 * One thing the watchdog does about an error.
 */
export type ErrorRecovery = (typeof ERROR_RECOVERIES)[number];

/**
 * The standard error classes (`notoriousError.ts`), named after .NET's exceptions, each with the
 * standard class it extends, or null for one that extends `NotoriousError` itself. Every code
 * belongs to one of them, and is read back from the wire as that class.
 */
export const STANDARD_ERRORS = {
  ArgumentError: null,
  ArgumentOutOfRangeError: "ArgumentError",
  InvalidOperationError: null,
  DisposedError: "InvalidOperationError",
  NotFoundError: null,
  NotSupportedError: null,
  NotImplementedError: null,
  TimeoutError: null,
  CanceledError: null,
  UnauthorizedError: null,
  FormatError: null,
  IOError: null,
  ConflictError: null,
  LimitExceededError: null,
  UnexpectedError: null,
} as const;

/**
 * The name of one standard error class.
 */
export type StandardErrorName = keyof typeof STANDARD_ERRORS;

/**
 * What a code declares: the part it comes from unless the place that raises it says otherwise,
 * its severity and its recovery. A recovery of `by-part` is the recovery of the part the error
 * came from (`RECOVERY_BY_PART`), for `unexpected`, which any part can raise. The class a code is
 * raised and read back as is the class whose table holds it.
 */
export interface ErrorDefinition {
  readonly part: ErrorPart;
  readonly severity: ErrorSeverity;
  readonly recovery: ErrorRecovery | "by-part";
}

/**
 * The codes of one class, each with its definition.
 */
export type ErrorCodeTable = Readonly<Record<string, ErrorDefinition>>;

/**
 * What the watchdog does when a part fails in a way nobody expected: a worker is started again
 * by its supervisor, the core by its host, the page reloads with its state, a region is drawn
 * again by its error boundary, and the shell or the process is started again by Windows.
 */
export const RECOVERY_BY_PART: Readonly<Record<ErrorPart, ErrorRecovery>> = {
  "core": "restart-core",
  "board-worker": "restart-worker",
  "content-worker": "restart-worker",
  "vault-worker": "restart-worker",
  "solve-worker": "restart-worker",
  "search-worker": "restart-worker",
  "history-worker": "restart-worker",
  "page": "reload-page",
  "region": "retry",
  "shell": "restart-app",
  "process": "restart-app",
  "agent": "none",
};

// The definitions the codes share, by part, severity and recovery. A table entry names one, so a
// script that carries a table carries each definition once.
const PROCESS_REFUSAL = { part: "process", severity: "refusal", recovery: "none" } as const;
const PROCESS_RETRY = { part: "process", severity: "recoverable", recovery: "retry" } as const;
const PROCESS_BY_PART = { part: "process", severity: "recoverable", recovery: "by-part" } as const;
const PROCESS_RESTART_APP = {
  part: "process",
  severity: "fatal",
  recovery: "restart-app",
} as const;
const CORE_REFUSAL = { part: "core", severity: "refusal", recovery: "none" } as const;
const CORE_RETRY = { part: "core", severity: "recoverable", recovery: "retry" } as const;
const CORE_FATAL = { part: "core", severity: "fatal", recovery: "none" } as const;
const CORE_RESTART_WORKER = {
  part: "core",
  severity: "recoverable",
  recovery: "restart-worker",
} as const;
const CORE_RESTART_CORE = {
  part: "core",
  severity: "recoverable",
  recovery: "restart-core",
} as const;
const CORE_FATAL_RESTART_CORE = {
  part: "core",
  severity: "fatal",
  recovery: "restart-core",
} as const;
const VAULT_REFUSAL = { part: "vault-worker", severity: "refusal", recovery: "none" } as const;
const VAULT_RETRY = { part: "vault-worker", severity: "recoverable", recovery: "retry" } as const;
const VAULT_KEPT = { part: "vault-worker", severity: "recoverable", recovery: "none" } as const;
const VAULT_RESTART_WORKER = {
  part: "vault-worker",
  severity: "recoverable",
  recovery: "restart-worker",
} as const;
const BOARD_REFUSAL = { part: "board-worker", severity: "refusal", recovery: "none" } as const;
const BOARD_RETRY = { part: "board-worker", severity: "recoverable", recovery: "retry" } as const;
const CONTENT_REFUSAL = { part: "content-worker", severity: "refusal", recovery: "none" } as const;
const CONTENT_RETRY = {
  part: "content-worker",
  severity: "recoverable",
  recovery: "retry",
} as const;
const PAGE_REFUSAL = { part: "page", severity: "refusal", recovery: "none" } as const;
const PAGE_RETRY = { part: "page", severity: "recoverable", recovery: "retry" } as const;
const PAGE_RUNS_ON = { part: "page", severity: "recoverable", recovery: "none" } as const;
const PAGE_RELOAD = { part: "page", severity: "recoverable", recovery: "reload-page" } as const;
const PAGE_FATAL = { part: "page", severity: "fatal", recovery: "none" } as const;
const REGION_RETRY = { part: "region", severity: "recoverable", recovery: "retry" } as const;
const SHELL_REFUSAL = { part: "shell", severity: "refusal", recovery: "none" } as const;
const SHELL_RETRY = { part: "shell", severity: "recoverable", recovery: "retry" } as const;
const AGENT_REFUSAL = { part: "agent", severity: "refusal", recovery: "none" } as const;

/**
 * The codes of `ArgumentError`: a value given is not valid.
 */
export const ARGUMENT_ERROR_CODES = {
  // A model address or request the AI provider interface refuses before anything is sent (ADR-0530).
  "model.address-refused": AGENT_REFUSAL,
  "model.request-refused": AGENT_REFUSAL,
  "argument.invalid": PROCESS_REFUSAL,
  // A command whose Code Mode search words or example its registry refuses (ADR-0413).
  "command.declaration-refused": PROCESS_REFUSAL,
  // A thread the core was asked to start with no specification (a missing argument), fatal.
  "worker.setup": CORE_FATAL,
  // A replica or board name that is not a vault id.
  "vault.bad-id": VAULT_REFUSAL,
  // A device key that cannot be used, or a device the vault's ledger does not admit asked to
  // write (ADR-0404 section 4).
  "vault.device-refused": VAULT_REFUSAL,
  // A key for a keyed hash of the vault (the manifest's MAC, a blob's name) that cannot be made:
  // bytes that are no vault key, or a purpose nobody chose (ADR-0404 sections 1 and 3).
  "vault.mac-refused": VAULT_REFUSAL,
  // The domain errors of the model, the vault, the protocol and the shell (#1284, #1286), each a
  // class over this one. Each says why in `problem`, which its context carries too.
  "board.edit-refused": BOARD_REFUSAL,
  "tree.refused": VAULT_REFUSAL,
  "thread.index-refused": VAULT_REFUSAL,
  "thread.messages-refused": VAULT_REFUSAL,
  "state.refused": CORE_REFUSAL,
  "vault.folder-refused": VAULT_REFUSAL,
  "vault.path-refused": VAULT_REFUSAL,
  // A remote storage endpoint refused before anything was sent to it: not https, credentials in
  // the address, a look-alike host (#1447, ADR-0333).
  "storage.endpoint-refused": VAULT_REFUSAL,
  "vault.image-refused": VAULT_REFUSAL,
  // A file a table's row is given that the vault does not keep (#1411).
  "vault.file-refused": VAULT_REFUSAL,
  // A new content document the vault would not make: a type no plugin here registers, or a
  // data version of no form (#1668).
  "vault.content-refused": VAULT_REFUSAL,
  // An asset registry of a newer schema, or a write to it that is not in its form (ADR-0435).
  "asset.registry-refused": VAULT_REFUSAL,
  "request.id-reused": CORE_REFUSAL,
  "shell.refused": SHELL_REFUSAL,
  // A plugin's model part a process was composed with and refused whole or in part: a kind its
  // manifest does not own, one already defined, a step it does not list (#1590, ADR-0368).
  "plugin.model-refused": PROCESS_REFUSAL,
} as const;

/**
 * The codes of `ArgumentOutOfRangeError`: a number or a size outside its limits.
 */
export const ARGUMENT_OUT_OF_RANGE_ERROR_CODES = {
  "argument.out-of-range": PROCESS_REFUSAL,
} as const;

/**
 * The codes of `InvalidOperationError`: not allowed in the current state.
 */
export const INVALID_OPERATION_ERROR_CODES = {
  "operation.invalid": PROCESS_REFUSAL,
  // A worker its supervisor stopped for good after it failed too often.
  "worker.stopped": CORE_FATAL,
  // The vault worker: it restarted before it answered (`VaultRestarted`), or refused a folder
  // (`VaultRefusal`).
  "vault.restarted": VAULT_RETRY,
  "vault.refused": VAULT_REFUSAL,
  // The model keys' encrypted file asked before it is unlocked (`KeyStoreLocked`, #1462).
  "key.locked": CORE_REFUSAL,
  // An agent turned off because its model is not available, asked to run (ADR-0547): the core
  // refuses by code, whatever route asked, and never picks another model.
  "agent.disabled": AGENT_REFUSAL,
  // The vault worker refusing to start, carry on or finish turning a vault into an encrypted one
  // (`VaultEncryptionError`, #1484): it is encrypted already, or the key is not its key.
  "vault.encryption-refused": VAULT_REFUSAL,
  // A board worker and the boards it holds: a board stopped after failing too often
  // (`BoardUnavailable`), a board already open, a board the server refused.
  "board.unavailable": BOARD_RETRY,
  // A request a board worker held when it failed and started again (`BoardWorkerRestarted`, #3898).
  "board.worker-restarted": BOARD_RETRY,
  "board.open": BOARD_REFUSAL,
  "board.refused": BOARD_REFUSAL,
  "board.operation-refused": BOARD_REFUSAL,
  // The core, as its host and its page bridge see it: not started yet, closing, a request it
  // refused, a topic it will not serve, and the core stopped for good after it failed too often.
  "core.starting": CORE_RETRY,
  "core.closing": CORE_REFUSAL,
  "core.refused": CORE_REFUSAL,
  "core.topic": CORE_REFUSAL,
  "core.stopped": CORE_FATAL,
  // The core's own refusals (#1285): a vault not open, a folder refused for a vault, a picture,
  // a render window or a replay the core would not make.
  "core.vault-closed": CORE_REFUSAL,
  // A vault the page asked to make that had not opened within the page's ceiling (parity pass 10).
  "core.vault-slow": PAGE_REFUSAL,
  "core.folder-refused": CORE_REFUSAL,
  "core.picture-refused": CORE_REFUSAL,
  "core.render-refused": CORE_REFUSAL,
  "core.replay-refused": CORE_REFUSAL,
  // What changed on a board since a point it does not hold, or one from before the full history
  // it keeps (ADR-0712): the `reason` in its context says which.
  "core.point-not-held": CORE_REFUSAL,
  // A plugin held back until its own release, which nothing turns on in this run (ADR-0403).
  "plugin.unreleased": CORE_REFUSAL,
  // An edit of a content document the content actor refused before it was applied: another
  // plugin's type, the envelope or a header field, a value outside its schema, a child container
  // (`ContentEditError`, ADR-0406 §3).
  "content.edit-refused": BOARD_REFUSAL,
  // A write, an open for editing or a read of content whose plugin is older here than the vault's
  // floor for it, or than the document: the device must update first (ADR-0408, #1663).
  "content.update-required": BOARD_REFUSAL,
  // A content worker and the documents it hosts (ADR-0436): a document whose worker is restarting
  // or stopped (`ContentUnavailable`), and an open the worker refused (a document already hosted,
  // a type no plugin registers, a worker holding as many documents as it may).
  "content.unavailable": CONTENT_RETRY,
  "content.open": CONTENT_REFUSAL,
  // A grouped undo or redo whose board half was stepped but a content half was not: the core
  // started again since, or the document was let go of (#1673, `contentGroups.ts`).
  "content.group-step": CONTENT_REFUSAL,
  // A pointed block's content the page could not read its first window of: refused, embedded too
  // deep, or closed before it arrived (#1670); the block shows its Unreadable placeholder.
  "content.unreadable": PAGE_REFUSAL,
  // A pointed block's content that has not synced here yet, as the page reads its first window's
  // refusal: the block shows its Arriving placeholder (#1663).
  "content.arriving": PAGE_REFUSAL,
  // A pointed block's content in the trash, whose plugin is off or held back until its own
  // release, or of a type this build has never heard of, as the page reads its first window's
  // refusal: the block shows the placeholder of that state (ADR-0404 §2, ADR-0434 §7).
  "content.trashed": PAGE_REFUSAL,
  "content.plugin-off": PAGE_REFUSAL,
  "content.unreleased": PAGE_REFUSAL,
  "content.newer": PAGE_REFUSAL,
  // A feature inside a plugin that ships, held back until its own release (ADR-0421).
  "feature.unreleased": CORE_REFUSAL,
  // A window the core asked something of: one not open, or one that refused.
  "window.gone": PAGE_REFUSAL,
  "window.refused": PAGE_REFUSAL,
  // A page reloaded three times in a minute, which stops and shows the crash screen (#1275).
  "page.looping": PAGE_FATAL,
  // A first page that never loaded in the tries it gets, so the window shows a notice (ADR-0664).
  "page.not-loading": PAGE_FATAL,
  // An agent's request the core would not carry out, and a board connection that did not open.
  "agent.refused": AGENT_REFUSAL,
  "agent.connection-refused": AGENT_REFUSAL,
  // The chat's cards and turns (ADR-0541, ADR-0542): an answer to an approval that is not waiting
  // (unknown, answered already, of another run or another window), a turn the core did not run in
  // this window, and a Redo whose Undo is no longer the last change of the person's history.
  "agent.approval-unknown": AGENT_REFUSAL,
  "agent.turn-unknown": AGENT_REFUSAL,
  "agent.turn-moved": AGENT_REFUSAL,
  // A command that cannot run, with the refusal the collaboration protocol carries as its reason
  // (`CommandError`, and the page's `PageCommandError`).
  "command.refused": PROCESS_REFUSAL,
  // An agent's Code Mode script that threw (ADR-0413).
  "codemode.script": AGENT_REFUSAL,
} as const;

/**
 * The codes of `DisposedError`: something used after it was closed.
 */
export const DISPOSED_ERROR_CODES = {
  "operation.disposed": PROCESS_REFUSAL,
} as const;

/**
 * The codes of `NotFoundError`: a block, board, vault, file or key that is not there.
 */
export const NOT_FOUND_ERROR_CODES = {
  "item.not-found": PROCESS_REFUSAL,
  "vault.unknown-board": VAULT_REFUSAL,
  // A content document the vault does not hold, or an id that is another kind's (ADR-0436).
  "vault.unknown-content": VAULT_REFUSAL,
  // A content document a block points at whose folder has not synced here yet (Arriving, #1663).
  "vault.content-arriving": VAULT_REFUSAL,
  // A content document a block points at that is in the asset registry's trash (Trashed, #1663).
  "vault.content-trashed": VAULT_REFUSAL,
  // A vault file the storage does not hold (#1422, ADR-0333).
  "storage.missing": VAULT_REFUSAL,
  "core.board-missing": CORE_REFUSAL,
  // A provider the person set up that is not there, and a credential kept for one that is gone from
  // the key store: the person is told to replace the key (ADR-0539).
  "provider.not-found": CORE_REFUSAL,
  "provider.credential-missing": CORE_REFUSAL,
  // A key that is kept but that its provider answered with a refusal: the agent is disabled and the
  // person is told to replace the key, never that it is gone.
  "provider.credential-refused": CORE_REFUSAL,
  // A model the agent is set to that its provider's last good list no longer holds (ADR-0547): the
  // agent is disabled and never switched.
  "model.not-listed": AGENT_REFUSAL,
} as const;

/**
 * The codes of `NotSupportedError`: a format, a version or a platform not handled.
 */
export const NOT_SUPPORTED_ERROR_CODES = {
  // A model that cannot call tools, asked to (ADR-0530).
  "model.tools-unsupported": AGENT_REFUSAL,
  "operation.not-supported": PROCESS_REFUSAL,
  // A remote storage backend that replaced a file it was asked to create only if absent, refused
  // before any vault file is sent to it (#1447, ADR-0333).
  "storage.overwrites": VAULT_REFUSAL,
  "board.schema-unsupported": BOARD_REFUSAL,
  // A computer with no running keyring: no session bus, no Secret Service, no `secret-tool`
  // (#1462, ADR-0352). The core keeps the model keys in an encrypted file instead.
  "shell.no-keyring": SHELL_REFUSAL,
} as const;

/**
 * The codes of `NotImplementedError`: a planned path not built yet.
 */
export const NOT_IMPLEMENTED_ERROR_CODES = {
  "operation.not-implemented": PROCESS_REFUSAL,
} as const;

/**
 * The codes of `TimeoutError`: a deadline passed.
 */
export const TIMEOUT_ERROR_CODES = {
  // A model that sent nothing for longer than its limit (ADR-0530).
  "model.stalled": { part: "agent", severity: "recoverable", recovery: "retry" },
  "operation.timed-out": PROCESS_RETRY,
  // The core worker silent past its host's wait (#1273), a window that did not answer in time,
  // and a page that stopped answering its host for 5 seconds (#1275).
  "core.silent": CORE_RESTART_CORE,
  "window.silent": PAGE_RETRY,
  "page.silent": PAGE_RELOAD,
  // A window's first page that neither loaded nor beat in time (ADR-0664).
  "page.first-load": PAGE_RELOAD,
  // An agent's Code Mode script that used its CPU time or ran past its wall time (ADR-0413).
  "codemode.cpu-time": AGENT_REFUSAL,
  "codemode.wall-time": AGENT_REFUSAL,
  // A Code Mode script's child process killed at its wall time, which the core records so the
  // person is told that Code Mode stopped a script and their work is safe (ADR-0490).
  "codemode.killed": { part: "agent", severity: "recoverable", recovery: "retry" },
  // A compaction worker that ran past its time, stopped by the vault worker; the next run tries
  // again (ADR-0414 §6, #1765).
  "compaction.silent": VAULT_RETRY,
  // A worker still running after its supervisor asked it to stop and waited out the grace: it is
  // ended all the same and kept in the thread's ledger of runaways (ADR-0451).
  "worker.runaway": CORE_RESTART_WORKER,
} as const;

/**
 * The codes of `CanceledError`: canceled on purpose.
 */
export const CANCELED_ERROR_CODES = {
  // A model turn the person stopped (ADR-0530).
  "model.canceled": AGENT_REFUSAL,
  "operation.canceled": PROCESS_REFUSAL,
  // A Code Mode run its client, the person or the session stopped (ADR-0413).
  "codemode.canceled": AGENT_REFUSAL,
  // A long loop of a worker its supervisor asked to stop, ended at its next pulse (ADR-0451).
  "worker.stop-requested": PROCESS_REFUSAL,
} as const;

/**
 * The codes of `UnauthorizedError`: outside an agent's scope or a fence.
 */
export const UNAUTHORIZED_ERROR_CODES = {
  // A model call to a host, port or redirect outside its one fence, refused before it leaves (ADR-0530).
  "model.fenced": AGENT_REFUSAL,
  "access.denied": PROCESS_REFUSAL,
  // A thread whose first answer broke its fence (`FenceError`), fatal.
  "worker.fenced": CORE_FATAL,
  "export.place-refused": CORE_REFUSAL,
  "vault.fenced": VAULT_REFUSAL,
  "agent.thread-refused": AGENT_REFUSAL,
  // An edit token for another document, one revoked when its board closed, or one never granted
  // (`ContentTokenRefused`, ADR-0436): nothing is written.
  "content.token-refused": CONTENT_REFUSAL,
  // A sync key that is not one, or a backend whose files were sealed with another key: nothing
  // is sent to it (#1423, ADR-0333).
  "sync.key-refused": VAULT_REFUSAL,
  // A vault whose files were sealed with another key than this device holds: refused by name, never
  // opened as empty (#1483, ADR-0339).
  "vault.key-refused": VAULT_REFUSAL,
  // A passphrase that does not unlock the model keys' encrypted file (#1462, ADR-0352).
  "key.passphrase-refused": CORE_REFUSAL,
} as const;

/**
 * The codes of `FormatError`: text or bytes that do not parse.
 */
export const FORMAT_ERROR_CODES = {
  // A model server that answered with something that is not the protocol: a page, a malformed stream (ADR-0530).
  "model.not-protocol": AGENT_REFUSAL,
  "data.malformed": PROCESS_REFUSAL,
  // The core's state, as the app's topic first sent it or sent it again, that does not fit what the
  // page reads (a core and a page of different builds, or a broken core). The code names the cause
  // for the page's typed error and its log message; the page's capture reports it to the host as
  // `page.unhandled`, the one code a host accepts for it. The page shows the crash screen itself.
  "page.snapshot-unreadable": PAGE_FATAL,
  // A value that claimed to be an error from another thread and did not read as one.
  "wire.unreadable": CORE_REFUSAL,
  // A worker that answered as another role, and an answer from the vault worker that did not
  // read as the request expects: a bug in trusted code, so the worker is restarted.
  "worker.answered": CORE_RESTART_WORKER,
  "vault.answered": VAULT_RESTART_WORKER,
  "crdt.unreadable": BOARD_REFUSAL,
  // An asset's label file past its size, or not a label of this format (ADR-0435).
  "asset.label-unreadable": VAULT_REFUSAL,
  // An agent's Code Mode script that does not parse (ADR-0413).
  "codemode.parse": AGENT_REFUSAL,
  // An agent's Code Mode script that does not type-check against its declarations (ADR-0413).
  "codemode.types": AGENT_REFUSAL,
  // QuickJS's WebAssembly that does not match the SHA-256 it shipped with, never compiled.
  "codemode.engine-changed": CORE_REFUSAL,
  "migration.step-failed": BOARD_REFUSAL,
  // A plugin's data a board worker left as stored: newer than this build, a step missing or a
  // step that threw; the board stays open and usable (#1562, ADR-0358).
  "migration.plugin-left": BOARD_REFUSAL,
  // Edits on a board that wait on this device for a plugin update before they are shared: kept,
  // told to the person in calm words, never thrown (#3565, ADR-0408).
  "migration.plugin-held": BOARD_REFUSAL,
  "migration.fixture-malformed": PROCESS_REFUSAL,
  "vault.blob-refused": VAULT_REFUSAL,
  "vault.document-unreadable": VAULT_REFUSAL,
  "vault.file-unusable": VAULT_REFUSAL,
  // A backend's copy of a vault file that is not a sealed file, was cut short or fails its check,
  // refused by name and never imported (#1423, ADR-0333).
  "sync.file-refused": VAULT_REFUSAL,
  // A file of an encrypted vault, or of a device cache, that is not a sealed file, was cut short,
  // changed or moved from another name: refused by name and never read (#1483, ADR-0339).
  "vault.sealed-refused": VAULT_REFUSAL,
  // A device or decision record of the vault's ledger that is not one, is misplaced, is not
  // signed by its device's admitted key, or is a decision its signer may not take (ADR-0404).
  "vault.record-refused": VAULT_REFUSAL,
  "core.pdf-picture": CORE_REFUSAL,
  // A link preview picture this device keeps that is not the picture its type says, met by an
  // export: the card is exported with no picture and the page runs on (#1881).
  "page.preview-picture-unreadable": PAGE_RUNS_ON,
} as const;

/**
 * The codes of `IOError`: the disk, a file or a channel to another thread failed.
 */
export const IO_ERROR_CODES = {
  // A model server that could not be reached, or that answered with an error status (ADR-0530).
  "model.unreachable": { part: "agent", severity: "recoverable", recovery: "retry" },
  "model.rejected": AGENT_REFUSAL,
  // A model server that is busy, limiting this key's requests or having trouble of its own (429, 500,
  // 502, 503, 504, 529): the same question may be answered a moment later.
  "model.connection-lost": { part: "agent", severity: "recoverable", recovery: "retry" },
  "model.busy": { part: "agent", severity: "recoverable", recovery: "retry" },
  // The models a person set up before providers that could not all be carried over this time: what
  // was carried stays, nothing is lost and the next start finishes it (ADR-0539 decision 8).
  "provider.migration-incomplete": { part: "core", severity: "recoverable", recovery: "none" },
  // A model setting or a list of a provider's models kept on this device that cannot be read (too
  // large, not JSON, not the list's shape): it is read as empty and written again by the next good
  // change (ADR-0539).
  "provider.unreadable": { part: "core", severity: "recoverable", recovery: "none" },
  // A provider that has not answered for three days with a list kept (ADR-0547): an agent set to
  // one of its models is disabled, and never switched.
  "provider.unreachable-for-good": AGENT_REFUSAL,
  "io.failed": PROCESS_RETRY,
  // A channel to a thread the core talks to (`ProtocolError`): the thread stopped, stayed
  // silent past its time, or refused the message.
  "worker.failed": CORE_RESTART_WORKER,
  "worker.silent": CORE_RESTART_WORKER,
  "worker.refused": CORE_REFUSAL,
  // Boards that could not save at close stay loaded and the vault retries them itself.
  "vault.close-unsaved": VAULT_KEPT,
  // The storage a vault is kept in refused or failed a read or write: a full disk, access taken
  // away, a server gone (#1422, ADR-0333). The vault keeps the change and saves it again.
  "storage.failed": VAULT_RETRY,
  // A compaction worker that stopped, or answered what does not read, before it rebuilt the
  // state; nothing was written and the next run tries again (ADR-0414 §6, #1765).
  "compaction.failed": VAULT_RETRY,
  // The shell's calls into Windows (#1286): a system call that answered a failure (an HRESULT
  // below zero, or no handle where one was made), which a later try may not meet.
  "shell.windows-failed": SHELL_RETRY,
  // The macOS Keychain and the Linux Secret Service refusing a secret's keep, read or delete
  // (#1462, ADR-0352): the status number, or the tool's exit code, in the context.
  "shell.keychain-failed": SHELL_RETRY,
  "shell.keyring-failed": SHELL_RETRY,
  // A key store, the credential store behind it or the credential worker's client that could not
  // keep, read or delete a key (#1646): built from safe facts alone (the store, the request, the
  // registered codes of what failed), never with the store's own error as its cause.
  "key.store-failed": CORE_RETRY,
  // A request from the page to the core (`BridgeError`): refused by the core, or answered with
  // what does not read; or never answered, the core restarting or the page leaving as it was sent.
  "bridge.refused": CORE_REFUSAL,
  "bridge.unanswered": PAGE_RETRY,
} as const;

/**
 * The codes of `ConflictError`: another writer changed it first.
 */
export const CONFLICT_ERROR_CODES = {
  "write.conflict": PROCESS_RETRY,
  // A board that kept changing while it was saved.
  "vault.busy": VAULT_RETRY,
  // A create of a vault file that is already there: files are written once, never replaced.
  "storage.exists": VAULT_REFUSAL,
  // A backend that holds another vault, or a folder with no vault on either side: a sync pass
  // copies nothing (#1423, ADR-0333).
  "sync.vault-refused": VAULT_REFUSAL,
  // A second provider of one kind at one address: refused with a pointer to Replace key (ADR-0539).
  "provider.exists": CORE_REFUSAL,
} as const;

/**
 * The codes of `LimitExceededError`: a budget or a quota reached.
 */
export const LIMIT_EXCEEDED_ERROR_CODES = {
  // A model reply past its size limit, cut and ended calmly (ADR-0530).
  "model.too-large": AGENT_REFUSAL,
  // A provider's list of models longer than the most kept, cut and said to be (ADR-0539).
  "provider.list-cut": AGENT_REFUSAL,
  "limit.exceeded": PROCESS_REFUSAL,
  // A thread holding more stopped workers still running than it tolerates (ADR-0451): it starts
  // nothing more, and the app is started again, since nothing inside it can end them.
  "worker.runaways": PROCESS_RESTART_APP,
  "vault.too-large": VAULT_REFUSAL,
  // A file past the storage's limit, refused before it is written or read into memory.
  "storage.too-large": VAULT_REFUSAL,
  "board.text-budget": BOARD_REFUSAL,
  // An export refused before it wrote anything, its drive short of the space it needs (#1381).
  "export.no-space": CORE_REFUSAL,
  // An agent's Code Mode script that used its memory, a run refused while too many run at once,
  // and one refused while its key is past its share of time (ADR-0413).
  "codemode.memory": AGENT_REFUSAL,
  "codemode.busy": AGENT_REFUSAL,
  "codemode.rate-limited": AGENT_REFUSAL,
  // Code Mode paused because its stopped hosts are still running and cannot be ended, so no more
  // are started and the app stays up (final pass F1 of the security review).
  "codemode.paused": AGENT_REFUSAL,
  // A message between the loader and a Code Mode child process longer than its limit: the child is
  // ended and the run is answered `codemode.isolate` (ADR-0490).
  "codemode.message-size": AGENT_REFUSAL,
  // Code Mode pausing itself for a key or the app after repeated failures, told to the core's
  // watchdog once as the pause begins so the person is told (ADR-0490); each run it then refuses
  // is `codemode.paused`, a refusal to the agent.
  "codemode.pausing": { part: "agent", severity: "recoverable", recovery: "none" },
} as const;

/**
 * The codes of `UnexpectedError`: something failed that nothing expected, with what was thrown
 * as its cause.
 */
export const UNEXPECTED_ERROR_CODES = {
  // Anything thrown that was not a NotoriousError, wrapped where it was caught.
  "unexpected": PROCESS_BY_PART,
  // The core failed (`CoreFailed`), or crashed and is started again by its host (#1273).
  "core.failed": CORE_FATAL_RESTART_CORE,
  "core.crashed": CORE_RESTART_CORE,
  // A Code Mode isolate that stopped on its own; its loader starts the next run in a fresh one.
  "codemode.isolate": { part: "agent", severity: "recoverable", recovery: "retry" },
  // The page's own watchdog (#1275, ADR-0324): one region that threw while drawing and was
  // replaced by its card, an error or rejection nothing on the page handled while the page ran
  // on, and the page that can no longer run and reloads with its state.
  "region.failed": REGION_RETRY,
  "page.unhandled": PAGE_RUNS_ON,
  "page.failed": PAGE_RELOAD,
  // The last session ended without a clean exit, found as the next one starts (#1272): nothing
  // was left running to log it, so the crash log is told on the restart.
  "process.ended": PROCESS_RESTART_APP,
} as const;

/**
 * Every standard class's table of codes. A new code is added to the table of the class it is
 * raised as, with its definition.
 */
export const ERROR_CODE_TABLES = {
  ArgumentError: ARGUMENT_ERROR_CODES,
  ArgumentOutOfRangeError: ARGUMENT_OUT_OF_RANGE_ERROR_CODES,
  InvalidOperationError: INVALID_OPERATION_ERROR_CODES,
  DisposedError: DISPOSED_ERROR_CODES,
  NotFoundError: NOT_FOUND_ERROR_CODES,
  NotSupportedError: NOT_SUPPORTED_ERROR_CODES,
  NotImplementedError: NOT_IMPLEMENTED_ERROR_CODES,
  TimeoutError: TIMEOUT_ERROR_CODES,
  CanceledError: CANCELED_ERROR_CODES,
  UnauthorizedError: UNAUTHORIZED_ERROR_CODES,
  FormatError: FORMAT_ERROR_CODES,
  IOError: IO_ERROR_CODES,
  ConflictError: CONFLICT_ERROR_CODES,
  LimitExceededError: LIMIT_EXCEEDED_ERROR_CODES,
  UnexpectedError: UNEXPECTED_ERROR_CODES,
} as const satisfies { readonly [Name in StandardErrorName]: ErrorCodeTable };

/**
 * The codes registered to the standard class `Name`, or to each of a union of classes.
 */
export type ErrorCodeOf<Name extends StandardErrorName> = Name extends StandardErrorName
  ? keyof (typeof ERROR_CODE_TABLES)[Name]
  : never;

/**
 * One registered code.
 */
export type ErrorCode = ErrorCodeOf<StandardErrorName>;

/**
 * The standard classes that extend the standard class `Name` directly (`ArgumentOutOfRangeError`
 * for `ArgumentError`), or never for one nothing extends.
 */
export type StandardChildOf<Name extends StandardErrorName> = {
  readonly [Child in StandardErrorName]: (typeof STANDARD_ERRORS)[Child] extends Name ? Child
    : never;
}[StandardErrorName];

/**
 * True when `table` holds `value` as one of its own codes; never for a name every object inherits
 * (`toString`, `__proto__`).
 */
export function isCodeIn<const Table extends ErrorCodeTable>(
  value: unknown,
  table: Table,
): value is keyof Table {
  return typeof value === "string" && Object.hasOwn(table, value);
}

/**
 * Every table with the name of its class, in the order the registry declares them.
 */
function tablesByClass(): [StandardErrorName, ErrorCodeTable][] {
  return Object.entries(ERROR_CODE_TABLES).flatMap(([name, table]) =>
    isStandardName(name) ? [[name, table]] : []
  );
}

/**
 * True for the name of a standard class.
 */
function isStandardName(value: string): value is StandardErrorName {
  return Object.hasOwn(STANDARD_ERRORS, value);
}

/**
 * Every registered code, in the order the registry declares them.
 */
export function errorCodeNames(): ErrorCode[] {
  return tablesByClass().flatMap(([, table]) =>
    Object.keys(table).flatMap((name) => isErrorCode(name) ? [name] : [])
  );
}

/**
 * True for a registered code. Only the registry's own names count, never a name every object
 * inherits (`toString`, `__proto__`).
 */
export function isErrorCode(value: unknown): value is ErrorCode {
  return Object.values(ERROR_CODE_TABLES).some((table) => isCodeIn(value, table));
}

/**
 * The standard class `code` is raised and read back as: the class whose table holds it.
 */
export function standardClassOf(code: ErrorCode): StandardErrorName {
  const found = tablesByClass().find(([, table]) => isCodeIn(code, table));
  return found === undefined ? "UnexpectedError" : found[0];
}

/**
 * What `code` declares: its default part, its severity and its recovery.
 */
export function errorDefinition(code: ErrorCode): ErrorDefinition {
  for (const [, table] of tablesByClass()) {
    const definition = Object.hasOwn(table, code) ? table[code] : undefined;
    if (definition !== undefined) return definition;
  }
  return UNEXPECTED_ERROR_CODES.unexpected;
}

/**
 * True for a registered code that the standard class `name`, or a standard class extending it
 * directly, is raised as: the codes a place that raises `name` may name.
 */
export function isCodeOf<Name extends StandardErrorName>(
  value: unknown,
  name: Name,
): value is ErrorCodeOf<Name | StandardChildOf<Name>> {
  if (!isErrorCode(value)) return false;
  const registered = standardClassOf(value);
  return registered === name || STANDARD_ERRORS[registered] === name;
}

/**
 * The recovery an error with `code` from `part` gets.
 */
export function recoveryOf(code: ErrorCode, part: ErrorPart): ErrorRecovery {
  const declared = errorDefinition(code).recovery;
  return declared === "by-part" ? RECOVERY_BY_PART[part] : declared;
}

/**
 * The message catalog id of the words a person sees for `code`: `error.` and the code, with each
 * hyphenated word in camel case (`migration.plugin-left` is `error.migration.pluginLeft`), since a
 * catalog id holds only letters and digits between its dots (#1600). Every registered code is
 * lower case words, so no two codes share an id. The screen that shows an error adds these words
 * to its catalog slice, under this id or under it and a dot and a part.
 */
export function errorMessageKey(code: ErrorCode): string {
  return `error.${code.replace(/-[a-z]/g, (match: string) => match.slice(1).toUpperCase())}`;
}
