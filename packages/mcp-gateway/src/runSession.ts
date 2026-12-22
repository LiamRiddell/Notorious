/**
 * @module
 * What the gateway does with a script session of a run (ADR-0413 decision 16, #1776): the scope as
 * a text the loader opens a session under and compares at the next run, the end of a session whose
 * run's changes were not applied, and the words an agent is told of its session. A session is kept
 * only when the run that ended well also had its change applied, so what a script's variables hold
 * always matches the board.
 */
import type { SessionEndReason, SessionReport, TransactedRun } from "@notorious/mcp-code-mode";
import type { Scope } from "./session.ts";

/**
 * What the gateway needs of the loader's runner to end a session.
 */
export interface SessionEnder {
  endSessions(
    match: { readonly key?: string; readonly session?: string },
    reason: SessionEndReason,
  ): number;
}

/**
 * The scope as a text that changes when what the key may do does, for a session to be opened and
 * kept under: its boards (sorted), whether it writes, its vault and its command groups.
 */
export function scopeText(scope: Scope): string {
  const boards = scope.boards === "all" ? "all" : [...scope.boards].sort();
  const groups = scope.groups === undefined ? null : [...scope.groups].sort();
  return JSON.stringify({ readOnly: scope.readOnly, boards, vault: scope.vault ?? null, groups });
}

/**
 * A run whose session the loader kept, but whose changes were not applied (the commit was refused),
 * has variables that no longer match the board: its session ends, and the answer says so.
 */
export function endedWithRun(
  run: TransactedRun,
  runner: SessionEnder,
  key: string,
  session: string,
): TransactedRun {
  const report = run.result.session;
  if (run.ok || report === undefined || !report.kept) return run;
  runner.endSessions({ key, session }, "failed");
  const ended = { ...report, kept: false, ended: "failed" as const };
  return { ...run, result: { ...run.result, session: ended } };
}

/**
 * What an agent is told of its session, in words: kept, or why it ended.
 */
export function sessionWords(report: SessionReport): string {
  const why: Readonly<Record<SessionEndReason, string>> = {
    idle: "it sat idle for five minutes",
    age: "it was thirty minutes old",
    scope: "what your key may do changed",
    revoked: "your key was revoked or changed",
    ended: "the conversation ended",
    failed: "a run in it failed, so nothing it held can be trusted",
    lost: "its process ended",
    evicted: "another conversation needed its place",
    closed: "the app closed",
  };
  const reason = report.ended === undefined ? null : why[report.ended];
  if (report.kept) {
    const opened = report.continued
      ? "Session kept: your earlier variables were there."
      : "Session opened.";
    const earlier = reason === null
      ? ""
      : `Your earlier session had ended: ${reason}. This run opened a new one. `;
    return `${earlier}${opened} Pass session: true again to use this script's variables.`;
  }
  return reason === null ? "No session was kept." : `The session ended: ${reason}.`;
}
