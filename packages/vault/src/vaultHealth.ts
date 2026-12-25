/**
 * @module
 * How a vault open in the vault worker is keeping (S-SETTINGS, Vault, Health): what its health
 * answers, and how a failed write is told apart as Windows refusing it or a full drive.
 */
import type { StorageReach } from "@notorious/storage";
import type { SkippedFile } from "./documentFiles.ts";

/**
 * How the vault is keeping: a save that is failing, and the files skipped as damaged when its
 * documents were opened (S-SETTINGS, Vault, Health).
 */
export interface VaultHealth {
  /**
   * Why saving is failing, or null while every save goes through.
   */
  readonly saveProblem: string | null;
  /**
   * True when the failure is a full disk, which the page says in its own words.
   */
  readonly diskFull: boolean;
  readonly skipped: readonly SkippedFile[];
  /**
   * Whether the vault folder can be reached: in place, moved or gone, or refused by Windows.
   */
  readonly reach: StorageReach;
  /**
   * The loaded boards another device migrated to a schema newer than this build reads
   * (ADR-0304): none of their edits is written, and the person is told to update. Absent means
   * none.
   */
  readonly newerBoards?: readonly string[];
  /**
   * The loaded boards that were shut that way and are readable again: the core lets them go and
   * opens them afresh, which migrates them again. Absent means none.
   */
  readonly reopen?: readonly string[];
  /**
   * True while a document is open without its crash journal, because another program holds the file
   * (#4342), or while an open board has not taken in yet what was read of it later: the last edits
   * from before Notorious stopped are safe and not shown yet. Saves go through all the same, so this
   * is never a `saveProblem`. Absent means that nothing waits so.
   */
  readonly journalUnread?: boolean;
  /**
   * True while another device has updated the vault tree past what this build reads (ADR-0308):
   * no edit of the tree is written, every board of the vault is shown read-only, and the person
   * is told to update. Absent means the tree is writable.
   */
  readonly newerTree?: boolean;
  /**
   * True when a newer Notorious wrote the vault itself, a newer format of `notorious.json`
   * (ADR-0408): it opened read-only, nothing in it is written, and the person is asked to update.
   * Absent means this build's format.
   */
  readonly newerVault?: boolean;
  /**
   * True while another device has updated the thread index past what this build reads: its
   * records wait in the crash journal and decisions are refused. Absent means writable.
   */
  readonly newerThreadIndex?: boolean;
  /**
   * The open threads another device has updated past what this build reads: they can be read
   * and nothing is posted to them. Absent means none.
   */
  readonly newerThreads?: readonly string[];
  /**
   * True while the vault's ledger does not admit this device (ADR-0404 §4): it reads the vault and
   * writes nothing until an owner's device admits it. Absent means it is admitted.
   */
  readonly waitingForAdmission?: boolean;
  /**
   * A short signature of the tree: how many times what other devices wrote was taken in and
   * changed it. It never moves for this device's own edits. The core reads the tree's settings and
   * entries again when it differs from the one it holds, so a change another device synced in
   * shows without reopening the vault (#2290).
   */
  readonly settingsSignature?: string;
}

/**
 * True when a write failed because Windows refused it.
 */
export function isAccessDenied(message: string): boolean {
  return /access is denied|permission denied|os error (?:5|13)\b/i.test(message);
}
