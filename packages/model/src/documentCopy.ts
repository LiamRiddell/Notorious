/**
 * @module
 * A copy of a document as it is now, for work that must not touch the document itself: a script's
 * run, a content type's step, a rebase. The CRDT cannot fork a document whose history was thinned
 * (ADR-0064), at its newest version either, so a copy goes through a snapshot, which every document
 * can write and an empty one can read (#4389).
 */
import { CrdtDocument } from "./crdt.ts";

/**
 * A copy of `document` with every edit made so far, a thinned one as thinned as it was. It writes
 * under a peer of its own, so what is made on it can be taken in by `document`.
 */
export function copyOf(document: CrdtDocument): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(document.exportSnapshot());
  return copy;
}
