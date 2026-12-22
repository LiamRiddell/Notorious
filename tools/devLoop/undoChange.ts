/**
 * @module
 * The panel's Undo: puts back the files of a thread's latest change and brings the change record in
 * step. It lives apart from the loop so the loop's file stays short.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ChangeStore } from "../devFeedback/changeStore.ts";
import { FEEDBACK_LIMITS } from "../devFeedback/schema.ts";
import { type FeedbackStore } from "../devFeedback/store.ts";
import { restoreFiles, snapshotTree, type TouchedFile } from "./snapshot.ts";
import { type ThreadHub } from "./threadHub.ts";
import { type WarmSessionPool } from "./warmSession.ts";

/**
 * What the loop remembers of one change, for Undo.
 */
export interface Change {
  readonly id: string;
  readonly before: string;
  readonly after: string;
  readonly files: readonly TouchedFile[];
}

/**
 * What Undo needs from the loop.
 */
export interface UndoContext {
  readonly store: FeedbackStore;
  readonly root: string;
  readonly sessions?: WarmSessionPool | undefined;
  readonly hub?: ThreadHub | undefined;
}

/**
 * Brings the thread's change record in step with the panel's Undo, which put `restored` files back
 * as `last.before` had them. When the undone run was the whole record, the record is closed as
 * reverted so Done is not offered for files that match the last commit again. When the record
 * spans earlier runs, the undo is added to it as a run, so Revert still reaches the rest and does
 * not mistake the restored files for the owner's edits. When the owner's edits left files
 * unrestored the record is left as it is, and a later Revert refuses and names them.
 */
async function concludeUndone(
  options: UndoContext,
  last: Change,
  restored: readonly string[],
  skipped: readonly string[],
): Promise<void> {
  const records = new ChangeStore(options.store.root);
  try {
    const view = await records.view(last.id);
    if (view.state !== "ready" || view.record === null || skipped.length > 0) return;
    if (view.record.baseline === last.before) {
      await records.conclude(last.id, "reverted", view.record.sequence, restored);
      return;
    }
    await records.record(last.id, {
      before: last.after,
      after: await snapshotTree(options.root),
      files: [],
      checks: view.record.checks,
      checksPassed: view.record.checksPassed,
    });
  } catch (error) {
    loggedFallback(error, undefined, "process");
  }
}

/**
 * Splits a change's files into those only this thread changed (`own`, safe to put back) and those
 * another remembered change also lists, each named with the thread: "thread 2: a.ts".
 */
async function splitShared(
  options: UndoContext,
  last: Change,
  changes: readonly Change[],
): Promise<{ own: TouchedFile[]; shared: string[] }> {
  const others = new Map<string, string>();
  for (const other of changes) {
    if (other.id === last.id) continue;
    for (const file of other.files) others.set(file.path.toLowerCase(), other.id);
  }
  const own: TouchedFile[] = [];
  const shared: string[] = [];
  for (const file of last.files) {
    const holder = others.get(file.path.toLowerCase());
    if (holder === undefined) own.push(file);
    else {
      const view = await options.store.get(holder).catch((error: unknown) =>
        loggedFallback(error, undefined, "process")
      );
      shared.push(
        `${view === undefined ? "another thread" : `thread ${view.number}`}: ${file.path}`,
      );
    }
  }
  return { own, shared };
}

/**
 * The threads of `changes` whose files are still moving: a run holds a slot in the scheduler and
 * has not yet cleared its running mark. The mark is cleared when the run settles its files, before
 * its last word (ADR-0619), while the slot is held a little longer for the run's closing work
 * (timing, leases). A thread in that closing work has finished, and an Undo pressed the moment it
 * says so must not be refused as "still working", so the slot alone does not count.
 */
async function workingThreads(
  options: UndoContext,
  changes: readonly Change[],
): Promise<Set<string>> {
  const working = new Set<string>();
  const records = new ChangeStore(options.store.root);
  for (const entry of changes) {
    if (options.hub?.scheduler.isRunning(entry.id) !== true) continue;
    if (await records.isRunning(entry.id)) working.add(entry.id);
  }
  return working;
}

/**
 * Undoes the latest change of a thread that has finished, answering on the Undo message
 * `messageId`. Undo is global, as its button is: it undoes the latest finished change of any
 * thread, and the note on that thread says so.
 */
export async function undo(
  options: UndoContext,
  agentName: string,
  changes: Change[],
  messageId: string,
): Promise<void> {
  const { store, root } = options;
  await store.claim(messageId, agentName).catch((error: unknown) =>
    loggedFallback(error, undefined, "process", ArgumentError)
  );
  // The latest change of a thread that has finished: a thread still working has not settled its
  // files, and putting them back under it would fight its next edit.
  const working = await workingThreads(options, changes);
  const index = changes.findLastIndex((entry) => !working.has(entry.id));
  const last = index < 0 ? undefined : changes.splice(index, 1)[0];
  if (last === undefined) {
    await store.fix(
      messageId,
      changes.length === 0
        ? "There is no change of mine to undo."
        : "Every change I have is on a thread that is still working; press Stop on it first.",
    );
    return;
  }
  // The thread's session remembers files that are about to change under it, so it starts again.
  options.sessions?.close(last.id);
  // A file another thread's change also lists is not put back: it would take that thread's edit
  // with it. It is left as it is, and the note says which thread to look at.
  const { own, shared } = await splitShared(options, last, changes);
  const result = await restoreFiles(root, last.before, last.after, own);
  const skipped = result.skipped.length === 0
    ? ""
    : ` Left alone because they changed since: ${result.skipped.join(", ")}.`;
  const alsoChanged = shared.length === 0
    ? ""
    : ` Left alone because another thread also changed them: ${shared.join("; ")}.`;
  const note = `Undone: restored ${result.restored.length} file(s).${skipped}${alsoChanged}`.slice(
    0,
    FEEDBACK_LIMITS.note,
  );
  await store.addToThread(last.id, "noted", "agent", note);
  await concludeUndone(options, last, result.restored, [...result.skipped, ...shared]);
  await store.fix(messageId, note);
}
