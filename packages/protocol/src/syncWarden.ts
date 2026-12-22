/**
 * @module
 * What the sync worker and the vault worker say on the port between them (ADR-0444, #1680): the
 * sync worker parses no vault content, so it asks the vault worker, which holds the vault's ledger
 * and reads its files, which removals the vault's rules made and which of this device's files are
 * never to be sent. The core makes the port when a sync starts and hands one end to each worker;
 * neither the core nor the shell host reads what passes on it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Sync as Sync worker
 *   participant Vault as Vault worker
 *   Sync->>Vault: warden.superseded (paths gone from one side)
 *   Vault-->>Sync: warden.answer (the paths a verified newer file here stands for)
 *   Sync->>Vault: warden.held
 *   Vault-->>Sync: warden.answer (this device's files never sent)
 * ```
 */
import {
  type Infer,
  list,
  literal,
  number,
  object,
  optional,
  text,
  variant,
} from "@notorious/validation";

/**
 * The most paths one question or answer names; a pass asks in batches of this many.
 */
export const MAX_WARDEN_PATHS = 10_000;

/**
 * The longest path a question or answer names, the vault path schema's limit.
 */
export const MAX_WARDEN_PATH = 512;

/**
 * How long the sync worker waits for the vault worker's answer before the pass stops: reading a
 * folder's snapshots and checking a chunk's signature on a busy computer.
 */
export const WARDEN_TIMEOUT_MS = 120_000;

const ASK_ID = number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true });

const PATHS = list(text({ min: 1, max: MAX_WARDEN_PATH }), { max: MAX_WARDEN_PATHS });

/**
 * A question from the sync worker: which of `paths`, each gone from this device or from the
 * backend since the last pass, the vault's rules removed, each because a newer file on this
 * device that opens and verifies stands for it; or which of this device's files are held and
 * never sent, naming, in `paths`, the chunks the pass is about to upload (ADR-0449), which the
 * vault worker may newly hold.
 */
export const WARDEN_ASK = variant("type", [
  object({ type: literal("warden.superseded"), id: ASK_ID, paths: PATHS }),
  object({ type: literal("warden.held"), id: ASK_ID, paths: optional(PATHS) }),
]);

/**
 * A question the vault worker answers.
 */
export type WardenAsk = Infer<typeof WARDEN_ASK>;

/**
 * The vault worker's answer: the paths it vouches for, or why it could not answer, in plain words
 * that hold no vault text.
 */
export const WARDEN_REPLY = variant("type", [
  object({ type: literal("warden.answer"), id: ASK_ID, paths: PATHS }),
  object({ type: literal("warden.failed"), id: ASK_ID, reason: text({ max: 300 }) }),
]);

/**
 * An answer the sync worker reads.
 */
export type WardenReply = Infer<typeof WARDEN_REPLY>;
