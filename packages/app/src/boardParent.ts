/**
 * @module
 * Where a new board goes (ADR-0186). Every board belongs to a project and the core refuses a
 * board with no parent, so each place in the app that makes a board names a project. When the
 * place has none (Home with no project chosen, a board that sat at the top before the vault was
 * migrated), the board goes to the project called Unfiled, made first when the vault has none.
 */
import { UNFILED_PROJECT_NAME } from "@notorious/protocol";
import type { TreeEntry } from "./types.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * The first top-level project called Unfiled, or null when the vault has none.
 */
export function unfiledProject(entries: readonly TreeEntry[]): string | null {
  const found = entries.find((entry) =>
    entry.kind === "project" && entry.parent === null && entry.name === UNFILED_PROJECT_NAME
  );
  return found === undefined ? null : found.id;
}

/**
 * The project a new board is made in: `parent` when the place names one, else the Unfiled
 * project, which `makeProject` makes (and answers the id of) when the vault has none. Refuses
 * when that project cannot be made, so a board is never made without a parent.
 */
export async function parentForNewBoard(
  entries: readonly TreeEntry[],
  parent: string | null,
  makeProject: (name: string) => Promise<string | null>,
): Promise<string> {
  if (parent !== null) return parent;
  const existing = unfiledProject(entries);
  if (existing !== null) return existing;
  const made = await makeProject(UNFILED_PROJECT_NAME);
  if (made === null) {
    throw new InvalidOperationError({
      message: "A board needs a project, and the Unfiled project could not be made.",
      part: "page",
    });
  }
  return made;
}
