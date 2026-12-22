import { assertEquals } from "@std/assert";
import { HOT_NOTE_EVENT, HOT_NOTE_KEY } from "../../devLive/hotEvents.ts";
import { listenHotNotes } from "../overlay/hotNote.ts";

/**
 * A session storage with one value, and a record of what was removed.
 */
function storage(initial: string | null) {
  const removed: string[] = [];
  return {
    removed,
    getItem: (key: string) => key === HOT_NOTE_KEY ? initial : null,
    removeItem: (key: string) => void removed.push(key),
  };
}

Deno.test("hot note: the reason a reload left is said once and then forgotten", () => {
  const said: string[] = [];
  const session = storage(
    "This change could not be applied in place, so the page reloaded: a context.",
  );
  const stop = listenHotNotes(
    { defaultView: new EventTarget() },
    session,
    (text) => said.push(text),
  );
  assertEquals(said, [
    "This change could not be applied in place, so the page reloaded: a context.",
  ]);
  assertEquals(session.removed, [HOT_NOTE_KEY]);
  stop();
});

Deno.test("hot note: a live client event is said, and nothing is said after stopping", () => {
  const said: string[] = [];
  const view = new EventTarget();
  const stop = listenHotNotes({ defaultView: view }, storage(null), (text) => said.push(text));
  view.dispatchEvent(
    new CustomEvent(HOT_NOTE_EVENT, {
      detail: { state: "applied", message: "Updated a.tsx in place." },
    }),
  );
  stop();
  view.dispatchEvent(new CustomEvent(HOT_NOTE_EVENT, { detail: { message: "late" } }));
  assertEquals(said, ["Updated a.tsx in place."]);
});

Deno.test("hot note: hostile details are ignored and long words are cut", () => {
  const said: string[] = [];
  const view = new EventTarget();
  listenHotNotes({ defaultView: view }, storage(null), (text) => said.push(text));
  for (const detail of [null, "text", 5, {}, { message: 5 }, { message: "" }]) {
    view.dispatchEvent(new CustomEvent(HOT_NOTE_EVENT, { detail }));
  }
  view.dispatchEvent(new Event(HOT_NOTE_EVENT));
  view.dispatchEvent(new CustomEvent(HOT_NOTE_EVENT, { detail: { message: "x".repeat(5_000) } }));
  assertEquals(said.length, 1);
  assertEquals(said[0]?.length, 300);
  // A page with no window has nothing to listen to and says nothing.
  assertEquals(typeof listenHotNotes({ defaultView: null }, storage(null), () => {}), "function");
});
