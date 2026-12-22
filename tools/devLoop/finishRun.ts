/**
 * @module
 * How a run of the dev loop ends: the wait for the page to build the change, the loop's own closing
 * note on the thread, and, for a Pick of design mode, the record that the variation is in the source.
 */
import { type FeedbackStore } from "../devFeedback/store.ts";
import { type BuildWait } from "./buildWait.ts";
import { fixNote } from "./prompts.ts";
import { type TouchedFile } from "./snapshot.ts";
import { type RunTimer } from "./timing.ts";
import { markApplied, markNotWritten, type PendingPick } from "./variations.ts";

/**
 * Says something on the thread as a note or a progress line.
 */
export type Say = (kind: "noted" | "progress", text: string) => Promise<unknown>;

/**
 * What a finished run hands to its closing step.
 */
export interface Finished {
  readonly id: string;
  readonly isReply: boolean;
  readonly started: number;
  readonly files: readonly TouchedFile[];
  readonly answer: string;
  readonly checks: string;
  readonly request: string;
  readonly putBack: readonly string[];
  readonly build: BuildWait | null;
  /**
   * The Pick this run writes into the source, when the thread is a design thread's.
   */
  readonly pick: PendingPick | null;
}

/**
 * Waits for the page to build the change, then closes the thread with the loop's own note: the
 * agent's words only when they are about the request, the files, and the real check results.
 */
export async function finishRun(
  options: { readonly store: FeedbackStore },
  say: Say,
  timer: RunTimer,
  done: Finished,
): Promise<void> {
  try {
    await closeRun(options, say, timer, done);
  } finally {
    // The variation is in the source once the change has built, so the page takes its preview
    // stylesheet away, even when the closing note failed. A run that wrote no file wrote nothing:
    // the page is told so and shows the round again.
    if (done.pick !== null) {
      if (done.files.length === 0) await markNotWritten(options.store.root, done.id, done.pick);
      else await markApplied(options.store.root, done.id, done.pick);
    }
  }
}

/**
 * The closing of a run: the build wait and the loop's own note. A Pick closes the design thread as
 * fixed, like a first run; an ordinary reply adds a note.
 */
async function closeRun(
  options: { readonly store: FeedbackStore },
  say: Say,
  timer: RunTimer,
  done: Finished,
): Promise<void> {
  const isReply = done.isReply && done.pick === null;
  if (done.build !== null) {
    // The build was awaited beside the checks, so it has usually finished; the line is said only
    // when the owner is really still waiting.
    const finished = await Promise.race([done.build.result, Promise.resolve(null)]);
    if (finished === null) await say("progress", "Waiting for the page to update");
    const built = finished ?? await done.build.result;
    if (built.at > 0) timer.markAt("buildDone", built.at);
    if (built.state === "error") {
      await say("noted", "The page has a build error after this change.");
    }
  }
  const note = fixNote(done.answer, done.files, done.checks, done.request, done.putBack);
  if (isReply) await say("noted", note);
  else await options.store.fix(done.id, note);
  timer.mark("fixed");
}
