/**
 * @module
 * The projects `board_list` tells an agent of (#3970): read from the tree with the boards directly
 * in each, in the vault's order, and safe against ids that look like prototype names.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { TreeEntry } from "@notorious/model";
import { projectsOfTree } from "../src/agentProjects.ts";

const TRIP = "01JB8Q00000000000000000BRD";
const BUDGET = "01JB8Q00000000000000000XYZ";
const NOTES = "01JB8Q00000000000000000NTS";

/**
 * A tree entry with the fields the list does not read filled in.
 */
function entry(
  kind: "project" | "board",
  id: string,
  parent: string | null,
  documentId: string | null,
  name = id,
): TreeEntry {
  return { kind, id, parent, documentId, name, index: 0 };
}

Deno.test("projectsOfTree: each project with its id, name, parent and the boards directly in it", () => {
  const tree = [
    entry("project", "1@1", null, null, "Trips"),
    entry("project", "2@1", "1@1", null, "Budgets"),
    entry("board", "3@1", "1@1", TRIP),
    entry("board", "4@1", "2@1", BUDGET),
    entry("board", "5@1", null, NOTES),
  ];
  assertEquals(projectsOfTree(tree), [
    { id: "1@1", name: "Trips", parent: null, boards: [TRIP] },
    { id: "2@1", name: "Budgets", parent: "1@1", boards: [BUDGET] },
  ]);
});

Deno.test("projectsOfTree: a vault with no project answers none, and an empty project is listed", () => {
  assertEquals(projectsOfTree([]), []);
  assertEquals(projectsOfTree([entry("board", "5@1", null, NOTES)]), []);
  assertEquals(projectsOfTree([entry("project", "1@1", null, null, "Empty")]), [
    { id: "1@1", name: "Empty", parent: null, boards: [] },
  ]);
});

Deno.test("projectsOfTree: a board with no document yet, and a parent that is no project, are not named", () => {
  const tree = [
    entry("project", "1@1", "9@9", null, "Orphan"),
    entry("board", "3@1", "1@1", null),
    entry("board", "4@1", "9@9", BUDGET),
  ];
  assertEquals(projectsOfTree(tree), [{ id: "1@1", name: "Orphan", parent: null, boards: [] }]);
});

Deno.test("projectsOfTree: ids and names that look like prototype names are ordinary text", () => {
  for (const word of PROTOTYPE_WORDS) {
    const tree = [entry("project", word, null, null, word), entry("board", "3@1", word, TRIP)];
    assertEquals(projectsOfTree(tree), [{ id: word, name: word, parent: null, boards: [TRIP] }]);
  }
});
