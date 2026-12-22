/**
 * @module
 * A whole edit session and edit link for the diagram editor's tests, which hand one over but drive
 * none of it: every method of the link does nothing and answers false. Built in full, so a test
 * never claims a half-made object is a link; the app's tests keep their own (a plugin's tests
 * reach the app only through its entries).
 */
import type { EditLink, EditSession } from "@notorious/app/plugin";

/**
 * An edit of a diagram's source, opened by a pointer, with nothing typed.
 */
export function fakeEditSession(fields: Partial<EditSession> = {}): EditSession {
  return {
    id: "edit-1",
    target: { item: "block", id: "d1" },
    kind: "mermaid",
    field: "text",
    entry: "pointer",
    caret: null,
    seed: null,
    opened: {},
    ...fields,
  };
}

/**
 * A link over `session` whose methods do nothing.
 */
export function fakeEditLink(session: EditSession = fakeEditSession()): EditLink {
  return {
    session,
    initial: () => "",
    initialMarks: () => null,
    initialLines: () => null,
    attach: () => () => {},
    changed: () => {},
    leave: () => {},
    undo: () => false,
    redo: () => false,
    move: () => false,
    hasMapParent: () => false,
    refuse: () => {},
    compositionEnded: () => {},
    slashChanged: () => {},
    convert: () => {},
  };
}
