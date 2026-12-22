/**
 * @module
 * What the sync worker says about a vault's backend (#1423): synced, syncing, offline (the
 * backend could not be reached, tried again on its own) or refused (the backend or this device
 * said no: another key, another vault, access refused, a full bucket, a vault folder moved), with
 * the reason in one sentence and the files a pass refused by name. Settings and the vault's
 * status show it (#1424); the local vault never waits on it.
 */
import { StorageFailedError } from "@notorious/storage";
import {
  type InferReadonly,
  list,
  nullable,
  number,
  object,
  oneOf,
  text,
} from "@notorious/validation";
import { NotoriousError, TimeoutError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { MAX_SYNCED_FILES } from "./vaultFiles.ts";

/**
 * The longest reason said, in characters: one sentence.
 */
export const MAX_REASON_LENGTH = 300;

/**
 * The longest reason a refused file is given, in characters: the refusal's own words, which name
 * the file.
 */
export const MAX_REFUSAL_LENGTH = 2_000;

/**
 * The most refused files a status lists by name; a pass that refuses more says how many.
 */
export const MAX_LISTED_REFUSALS = 20;

const MOMENT = nullable(number({ min: 0, max: 8_640_000_000_000_000, whole: true }));

/**
 * A file a pass would not copy, by name, with the reason in the refusal's own words.
 */
export const REFUSED_FILE = object({
  path: text({ min: 1, max: 512 }),
  /**
   * The refusal's registered code: `sync.file-refused` or `storage.too-large`.
   */
  code: text({ min: 1, max: 64 }),
  reason: text({ max: MAX_REFUSAL_LENGTH }),
});

/**
 * A refused file.
 */
export type RefusedFile = InferReadonly<typeof REFUSED_FILE>;

/**
 * What the sync worker says about a vault's backend, as the shell host reads it from the worker.
 */
export const SYNC_STATUS = object({
  /**
   * Where syncing stands.
   */
  state: oneOf(["syncing", "synced", "offline", "refused"], "A sync state"),
  /**
   * Why it is offline or refused, in one sentence; null when it is not.
   */
  reason: nullable(text({ max: MAX_REASON_LENGTH })),
  /**
   * The registered code of the failure that stopped the last pass; null when none did.
   */
  code: nullable(text({ min: 1, max: 64 })),
  /**
   * Files the last pass refused by name (cut short, changed, too large), at most
   * `MAX_LISTED_REFUSALS`.
   */
  refused: list(REFUSED_FILE, { max: MAX_LISTED_REFUSALS }),
  /**
   * How many files the last pass refused in all.
   */
  refusedCount: number({ min: 0, max: MAX_SYNCED_FILES, whole: true }),
  /**
   * When a pass last ended with both sides in step, in milliseconds since 1970; null before one.
   */
  syncedAt: MOMENT,
  /**
   * When the next try is due after a failure, in milliseconds since 1970; null when none waits.
   */
  retryAt: MOMENT,
});

/**
 * What the sync worker says about a vault's backend.
 */
export type SyncStatus = InferReadonly<typeof SYNC_STATUS>;

/**
 * Where syncing stands: syncing, synced, offline (tried again on its own) or refused (the person
 * has something to fix).
 */
export type SyncState = SyncStatus["state"];

/**
 * The status before the first pass.
 */
export const STARTING_STATUS: SyncStatus = {
  state: "syncing",
  reason: null,
  code: null,
  refused: [],
  refusedCount: 0,
  syncedAt: null,
  retryAt: null,
};

/**
 * True for a failure that is the network's or the backend's for now (a dropped connection, a
 * deadline passed, a server failing), which is tried again on its own; false for a refusal that
 * needs the person (another key or vault, access refused, a full bucket, a vault moved).
 */
export function isOffline(error: unknown): boolean {
  if (error instanceof StorageFailedError) return error.problem === "failed";
  return error instanceof TimeoutError;
}

/**
 * One sentence for a failure that stopped a pass: the error's own words, cut to one sentence's
 * length. A failure that is not one of ours is logged, and said as its kind alone.
 */
export function stopReason(error: unknown): { readonly reason: string; readonly code: string } {
  const typed = error instanceof NotoriousError ? error : logFailure(error, "core");
  const words = typed.message === "" ? "Syncing stopped." : typed.message;
  const reason = words.length > MAX_REASON_LENGTH
    ? `${words.slice(0, MAX_REASON_LENGTH - 1)}…`
    : words;
  return { reason, code: typed.code };
}
