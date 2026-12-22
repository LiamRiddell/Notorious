/**
 * @module
 * Hears the Stop button while a run is going. The button writes the owner's note `STOP_NOTE` to
 * the thread; this watches the store's folder for changes (an event from the platform, no timer),
 * reads the thread when something changed, and aborts the run when the note is there and is newer
 * than the run.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { STOP_NOTE } from "../devFeedback/schema.ts";
import type { FeedbackStore } from "../devFeedback/store.ts";
import { VariationStore } from "../devFeedback/variationStore.ts";

/**
 * True when the thread holds the owner's Stop note written at or after `since`.
 */
export async function stopRequested(
  store: FeedbackStore,
  id: string,
  since: string,
): Promise<boolean> {
  const view = await store.get(id);
  return view.history.some((entry) =>
    entry.kind === "noted" && entry.by === "owner" && entry.text === STOP_NOTE && entry.at >= since
  );
}

/**
 * Watches the store's folder for changes and aborts `controller` the first time `wanted` answers
 * true. Returns what ends the watch, which the caller runs when the run is over.
 */
function watchUntil(
  store: FeedbackStore,
  controller: AbortController,
  wanted: () => Promise<boolean>,
): () => void {
  const watcher = Deno.watchFs(store.root, { recursive: true });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    watcher.close();
  };
  void (async () => {
    for await (const _event of watcher) {
      // One failed read (a file caught mid-write) is logged and the watch goes on; it must not
      // leave the run with no Stop.
      const hit = await wanted().catch((error: unknown) => loggedFallback(error, false, "process"));
      if (!hit) continue;
      controller.abort();
      return close();
    }
  })().catch((error: unknown) => {
    // Closing the watcher at the run's end raises BadResource inside the loop, which is expected.
    if (!(error instanceof Deno.errors.BadResource)) loggedFallback(error, undefined, "process");
  });
  return close;
}

/**
 * Watches for a Stop on thread `id` and aborts `controller` when one comes. Returns what ends the
 * watch, which the caller runs when the run is over.
 */
export function watchForStop(
  store: FeedbackStore,
  id: string,
  since: string,
  controller: AbortController,
): () => void {
  return watchUntil(store, controller, () => stopRequested(store, id, since));
}

/**
 * Watches for the owner's pick (or revise) of a variation of thread `id` and aborts `controller`
 * when one is recorded, so a round that is still being written stops being written once a row is
 * chosen. `writing` is the round the run is writing: a revise made on an earlier round is not for it.
 */
export function watchForPick(
  store: FeedbackStore,
  id: string,
  controller: AbortController,
  writing = 1,
): () => void {
  return watchUntil(
    store,
    controller,
    async () => {
      const folded = await new VariationStore(store.root).fold(id);
      // A pick, or a revise asked for on the rows already in, ends the reply: the rows are the round.
      return folded.phase === "picked" ||
        (folded.pendingRevise !== undefined && folded.pendingRevise.round >= writing);
    },
  );
}
