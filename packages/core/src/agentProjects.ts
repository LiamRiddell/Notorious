/**
 * @module
 * The projects of a vault as `board_list` tells an agent of them (#3970): each project's tree id,
 * name and parent project, with the document ids of the boards directly in it, in the order the
 * vault shows them. The gateway narrows the list to the agent's scope; this reads the tree only.
 *
 * ```mermaid
 * flowchart LR
 *   TREE["Vault tree entries"] --> PROJECTS["projectsOfTree"]
 *   PROJECTS --> GATEWAY["Gateway: projectsFor the agent's scope"]
 *   GATEWAY --> LIST["board_list: boards and projects"]
 * ```
 */
import type { TreeEntry } from "@notorious/model";
import type { ProjectSummary } from "@notorious/mcp-gateway";

/**
 * The projects in `entries`, each with the boards directly in it. A board whose document is not
 * yet known is left out, and a parent that is not a project in the tree reads as the top of the
 * vault. Entries are matched by id in a `Map`, so an id such as `__proto__` is an ordinary key.
 */
export function projectsOfTree(entries: readonly TreeEntry[]): ProjectSummary[] {
  const projectIds = new Set(
    entries.flatMap((entry) => entry.kind === "project" ? [entry.id] : []),
  );
  const boardsIn = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.kind !== "board" || entry.documentId === null || entry.parent === null) continue;
    const held = boardsIn.get(entry.parent) ?? [];
    held.push(entry.documentId);
    boardsIn.set(entry.parent, held);
  }
  return entries.flatMap((entry) =>
    entry.kind === "project"
      ? [{
        id: entry.id,
        name: entry.name,
        parent: entry.parent !== null && projectIds.has(entry.parent) ? entry.parent : null,
        boards: boardsIn.get(entry.id) ?? [],
      }]
      : []
  );
}
