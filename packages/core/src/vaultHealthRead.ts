/**
 * @module
 * The vault worker's health answer and problem names, read defensively (ADR-0319): a field the
 * worker got wrong falls back on its own, and lists are cut to what the page is told.
 */
import type { VaultHealth, VaultProblem, VaultReach } from "@notorious/vault";
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { ownField } from "@notorious/validation";

/**
 * The problems a vault folder can have, as the vault worker names them.
 */
const VAULT_PROBLEMS: readonly VaultProblem[] = [
  "not_a_vault",
  "bad_manifest",
  "newer_format",
  "folder_not_empty",
  "missing_folder",
  "cant_read",
  "key_missing",
  "other_key",
  "older_format",
  "manifest_changed",
];

/**
 * Every way the vault folder can be reached, for reading one back.
 */
const REACHES: readonly VaultReach[] = ["ok", "moved", "denied"];

/**
 * The most skipped files the page is told about.
 */
export const MAX_SHOWN_SKIPPED = 200;

/**
 * The most boards a health answer names in one list: the boards a core holds open are far fewer.
 */
const MAX_NAMED_BOARDS = 1_000;

/**
 * The board ids in a health answer's list, read defensively: anything that is not a list of
 * board ids reads as none, and a list is cut at MAX_NAMED_BOARDS.
 */
function boardIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_NAMED_BOARDS).filter((id): id is string =>
    typeof id === "string" && BOARD_ID_PATTERN.test(id)
  );
}

/**
 * The vault worker's health answer, read defensively.
 */
export function readHealth(value: unknown): VaultHealth {
  // Each field is read on its own: one the worker got wrong falls back without the others.
  const problem = ownField(value, "saveProblem");
  const skipped = ownField(value, "skipped");
  const reach = ownField(value, "reach");
  const newer = boardIds(ownField(value, "newerBoards"));
  const reopen = boardIds(ownField(value, "reopen"));
  const threads = boardIds(ownField(value, "newerThreads"));
  const signature = ownField(value, "settingsSignature");
  return {
    saveProblem: typeof problem === "string" ? problem.slice(0, 500) : null,
    diskFull: ownField(value, "diskFull") === true,
    reach: REACHES.find((known) => known === reach) ?? "ok",
    // Named only when there are any, so a vault with nothing wrong reads as it always did.
    ...(newer.length > 0 ? { newerBoards: newer } : {}),
    ...(reopen.length > 0 ? { reopen } : {}),
    ...(typeof signature === "string" ? { settingsSignature: signature.slice(0, 64) } : {}),
    ...(ownField(value, "newerTree") === true ? { newerTree: true } : {}),
    ...(ownField(value, "newerVault") === true ? { newerVault: true } : {}),
    ...(ownField(value, "newerThreadIndex") === true ? { newerThreadIndex: true } : {}),
    ...(ownField(value, "journalUnread") === true ? { journalUnread: true } : {}),
    ...(threads.length > 0 ? { newerThreads: threads } : {}),
    skipped: (Array.isArray(skipped) ? skipped : []).slice(0, MAX_SHOWN_SKIPPED).flatMap((item) => {
      const path = ownField(item, "path");
      const problem = ownField(item, "problem");
      return typeof path === "string" && typeof problem === "string"
        ? [{ path: path.slice(0, 1_000), problem: problem.slice(0, 100) }]
        : [];
    }),
  };
}

/**
 * A problem name from the worker, read defensively: anything unknown reads as damaged.
 */
export function readProblem(value: unknown): VaultProblem {
  return VAULT_PROBLEMS.find((problem) => problem === value) ?? "bad_manifest";
}
