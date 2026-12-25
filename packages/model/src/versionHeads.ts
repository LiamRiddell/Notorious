/**
 * @module
 * The heads of a version a document has passed: the short form a `BoardPoint` keeps (ADR-0712),
 * read from the version bytes a store kept when it last wrote (ADR-0719). Apart from `crdt.ts`,
 * whose `frontiers()` answers the same for the version the document is at now.
 */
import { VersionVector } from "loro-crdt";
import { type CrdtDocument, CrdtError, loroOf } from "./crdt.ts";

/**
 * The heads of `version` (what `document.version()` returned earlier), each `counter@peer`, as
 * `document.frontiers()` answered them then. Empty for the version before any change. A version
 * that cannot be read, or that names a change the document does not hold, is refused as corrupt.
 */
export function headsOfVersion(document: CrdtDocument, version: Uint8Array): string[] {
  const loro = loroOf(document);
  let vector: VersionVector;
  try {
    vector = VersionVector.decode(version);
  } catch (error) {
    throw new CrdtError("corrupt", "the version cannot be read", { cause: error });
  }
  const held = loro.oplogVersion().compare(vector);
  if (held === undefined || held < 0) {
    throw new CrdtError("corrupt", "the version names a change the document does not hold");
  }
  return loro.vvToFrontiers(vector).map(({ peer, counter }) => `${counter}@${peer}`);
}
