/**
 * @module
 * The notes search as the navigation panel lives it (#3983): one ask of the core for the text
 * typed, begun a short moment after the last key so a word typed fast is asked once, with a
 * skeleton only when the answer is slow (`duration-fast`), and an answer for words that are no
 * longer in the field dropped, never drawn. A failed ask is a state of its own, said calmly.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Quiet: words typed
 *   Quiet --> Asked: the field rests for NOTES_REST_MS
 *   Quiet --> Waiting: the answer is slow
 *   Asked --> Done: answered
 *   Asked --> Failed: the core refused
 *   Quiet --> [*]: more words typed, the ask is canceled
 *   Waiting --> [*]: more words typed, the ask is canceled
 * ```
 */
import { useEffect, useState } from "react";
import { DURATION } from "@notorious/ui/motion";
import { unlessCoreFailed } from "./bridge.ts";
import { NOTES_OFF, notesQuery, type NotesSearch, type NotesView } from "./navigationNotes.ts";

/**
 * How long the field rests before the core is asked, in milliseconds: shorter than a pause in
 * typing, so the answer for a word that just ended is not waiting behind a second ask.
 */
export const NOTES_REST_MS = 90;

/**
 * Runs `run` after `ms` milliseconds and returns how to cancel it.
 */
export type NotesLater = (run: () => void, ms: number) => () => void;

const QUIET: NotesView = { phase: "quiet", hits: [], reading: 0 };
const WAITING: NotesView = { phase: "waiting", hits: [], reading: 0 };
const FAILED: NotesView = { phase: "failed", hits: [], reading: 0 };

/**
 * The timer the page uses.
 */
const later: NotesLater = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/**
 * Asks `search` for `asked` once the field has rested, and tells `publish` what the panel shows:
 * waiting when the answer is slow, then done or failed. Returns how to cancel: after it, nothing
 * more is published, so an answer for words no longer in the field is dropped. A failure the page
 * has no answer for (anything but a refusal or an unreadable answer from the core) is thrown on.
 */
export function beginNotesAsk(
  search: NotesSearch,
  asked: string,
  publish: (view: NotesView) => void,
  after: NotesLater = later,
): () => void {
  let current = true;
  const say = (view: NotesView) => {
    if (current) publish(view);
  };
  const stopSlow = after(() => say(WAITING), NOTES_REST_MS + DURATION["duration-fast"]);
  const stopRest = after(() => {
    search(asked).then(
      (answer) => say({ phase: "done", ...answer }),
      (error: unknown) => say(unlessCoreFailed(error, FAILED)),
    );
  }, NOTES_REST_MS);
  return () => {
    current = false;
    stopRest();
    stopSlow();
  };
}

/**
 * What the hook holds: the words the view is for, and the view.
 */
interface Held {
  readonly asked: string;
  readonly view: NotesView;
}

/**
 * The view of the notes search for `query`: off when the panel has no `search`, quiet for a blank
 * field or while the ask is young, waiting once it is slow, then done or failed. A view held for
 * other words than those in the field is never returned.
 */
export function useNotes(query: string, search: NotesSearch | undefined): NotesView {
  const asked = notesQuery(query);
  const [held, setHeld] = useState<Held>({ asked: "", view: QUIET });
  useEffect(() => {
    if (search === undefined || asked === "") return;
    return beginNotesAsk(search, asked, (view) =>
      // An answer that already came for these words is never replaced by waiting.
      setHeld((now) => view.phase === "waiting" && now.asked === asked ? now : { asked, view }));
  }, [asked, search]);
  if (search === undefined) return NOTES_OFF;
  return held.asked === asked && asked !== "" ? held.view : QUIET;
}
