/**
 * @module
 * A whole edit session and edit link for tests that need one to hand over but drive none of
 * it: every method of the link does nothing and answers false, and a test replaces the parts it
 * listens to. Built in full, so a test never claims a half-made object is a link.
 */
import type { EditLink, EditSession } from "../src/blocks/shared/editingContract.ts";

/**
 * An edit of a sticky's text, opened by a pointer, with nothing typed.
 */
export function fakeEditSession(fields: Partial<EditSession> = {}): EditSession {
  return {
    id: "edit-1",
    target: { item: "block", id: "n1" },
    kind: "sticky",
    field: "text",
    entry: "pointer",
    caret: null,
    seed: null,
    opened: {},
    ...fields,
  };
}

/**
 * A link over `session` whose methods do nothing, with `methods` in place of any of them.
 */
export function fakeEditLink(
  methods: Partial<Omit<EditLink, "session">> = {},
  session: EditSession = fakeEditSession(),
): EditLink {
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
    ...methods,
  };
}
