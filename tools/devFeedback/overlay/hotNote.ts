/// <reference lib="dom" />
/**
 * @module
 * Says, in plain words, what hot apply did (ADR-0641, docs/architecture/dev-feedback.md, Hot
 * apply): a component was updated in place, or a change could not be and the page reloaded, which
 * the live client leaves a reason for in session storage because the reload ends the page that knew
 * it. The words are the live client's; this only carries them to the overlay's note.
 */
import { HOT_NOTE_EVENT, HOT_NOTE_KEY } from "../../devLive/hotEvents.ts";

/**
 * The most characters of a note shown.
 */
const MAX_NOTE_CHARACTERS = 300;

/**
 * Reads the reason left by the reload that ended the last page, once, and says it. Then listens for
 * the live client's events and says each. Answers a function that stops listening.
 */
export function listenHotNotes(
  document: { readonly defaultView: EventTarget | null },
  session: Pick<Storage, "getItem" | "removeItem">,
  say: (text: string) => void,
): () => void {
  const left = session.getItem(HOT_NOTE_KEY);
  if (left !== null) {
    session.removeItem(HOT_NOTE_KEY);
    say(left.slice(0, MAX_NOTE_CHARACTERS));
  }
  const view = document.defaultView;
  const heard = (event: Event) => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : null;
    const message = typeof detail === "object" && detail !== null
      ? Reflect.get(detail, "message")
      : null;
    if (typeof message === "string" && message !== "") say(message.slice(0, MAX_NOTE_CHARACTERS));
  };
  view?.addEventListener(HOT_NOTE_EVENT, heard);
  return () => view?.removeEventListener(HOT_NOTE_EVENT, heard);
}
