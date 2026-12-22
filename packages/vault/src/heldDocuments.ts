/**
 * @module
 * The documents whose edits wait on this device for a plugin update (#3564, child of #2452): a
 * chunk held back from sync (`HeldChunks`) lives under `docs/<document>/changes/<replica>/`, so the
 * list of held paths names the documents. The vault worker answers `vault.held` with these ids,
 * sorted, distinct and at most MAX_HELD_DOCUMENTS, and the core hands them to the page, which says
 * on each board that some edits wait for the update. Only ids that read as a document id leave
 * here, never a path, a replica or a name; the tree's and the thread index's held chunks belong to
 * no board and are left out.
 */
import { ID_PATTERN } from "./ids.ts";

/**
 * The most documents named in one answer; the page and the core read no more.
 */
export const MAX_HELD_DOCUMENTS = 1_000;

/**
 * The ids of the documents `paths` are chunks of, distinct and sorted, at most MAX_HELD_DOCUMENTS.
 * A path that is not under `docs/<document id>/` names nothing, so a damaged or hostile record
 * adds no id the vault never had.
 */
export function heldDocumentsOf(paths: readonly string[]): readonly string[] {
  const documents = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    const document = parts[1];
    if (parts[0] === "docs" && document !== undefined && ID_PATTERN.test(document)) {
      documents.add(document);
    }
  }
  return [...documents].sort().slice(0, MAX_HELD_DOCUMENTS);
}
