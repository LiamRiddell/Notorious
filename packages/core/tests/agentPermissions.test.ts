/**
 * @module
 * What an agent's permissions reach (#1558, ADR-0361): the scope from the tree, permissions that
 * do not hold together, and whether one set reaches no further than another, which keeps an agent
 * from making an agent wider than itself.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { AgentPermissions } from "@notorious/protocol";
import {
  type AgentTreeEntry,
  boardsReached,
  permissionsOfReach,
  permissionsProblem,
  projectBoards,
  reachesNoFurther,
  reachScope,
  scopeOf,
} from "../src/agentPermissions.ts";

const VAULT = "01JB8Q0000000000000000VAT1";
const TRIP = "01JB8Q00000000000000000BRD";
const BUDGET = "01JB8Q00000000000000000XYZ";
const NOTES = "01JB8Q00000000000000000NTS";

/**
 * A project `1@1` holding the trip board and a project `2@1` inside it holding the budget, and the
 * notes board at the top of the vault.
 */
const TREE: readonly AgentTreeEntry[] = [
  { kind: "project", id: "1@1", parent: null, documentId: null },
  { kind: "project", id: "2@1", parent: "1@1", documentId: null },
  { kind: "board", id: "3@1", parent: "1@1", documentId: TRIP },
  { kind: "board", id: "4@1", parent: "2@1", documentId: BUDGET },
  { kind: "board", id: "5@1", parent: null, documentId: NOTES },
];

const WHOLE: AgentPermissions = { reach: "vault", write: true };
const READER: AgentPermissions = { reach: "vault", write: false };
const PROJECT: AgentPermissions = { reach: "project", project: "1@1", write: true };
const INNER: AgentPermissions = { reach: "project", project: "2@1", write: true };
const TRIP_ONLY: AgentPermissions = { reach: "boards", boards: [TRIP], write: true };

Deno.test("projectBoards: a project reaches its boards and those of the projects inside it", () => {
  assertEquals(projectBoards(TREE, "1@1")?.sort(), [BUDGET, TRIP].sort());
  assertEquals(projectBoards(TREE, "2@1"), [BUDGET]);
  assertEquals(projectBoards(TREE, "9@9"), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(projectBoards(TREE, word), null);
});

Deno.test("scopeOf: each reach gives its boards, read only without write, with its groups", () => {
  assertEquals(scopeOf(WHOLE, VAULT, TREE), { readOnly: false, boards: "all", vault: VAULT });
  assertEquals(scopeOf(READER, VAULT, TREE).readOnly, true);
  assertEquals(scopeOf(TRIP_ONLY, VAULT, TREE).boards, [TRIP]);
  const grouped = scopeOf({ ...WHOLE, groups: ["core", "comments"] }, VAULT, TREE);
  assertEquals(grouped.groups, ["core", "comments"]);
});

Deno.test("boardsReached: a board or project no longer in the vault reaches nothing", () => {
  const gone: AgentPermissions = {
    reach: "boards",
    boards: [TRIP, "01JB8Q0000000000000000GONE"],
    write: true,
  };
  assertEquals(boardsReached(gone, TREE), [TRIP]);
  assertEquals(boardsReached({ reach: "project", project: "9@9", write: true }, TREE), []);
});

Deno.test("permissionsProblem: permissions that do not hold together are named", () => {
  assertEquals(permissionsProblem(WHOLE, TREE), null);
  assertEquals(permissionsProblem(PROJECT, TREE), null);
  assertEquals(permissionsProblem(TRIP_ONLY, TREE), null);
  const bad: AgentPermissions[] = [
    { reach: "vault", project: "1@1", write: true },
    { reach: "project", write: true },
    { reach: "project", project: "9@9", write: true },
    { reach: "project", project: "1@1", boards: [TRIP], write: true },
    { reach: "boards", write: true },
    { reach: "boards", boards: ["01JB8Q0000000000000000GONE"], write: true },
    { reach: "boards", boards: [TRIP, TRIP], write: true },
    { reach: "vault", write: true, groups: ["nonsense"] },
    { reach: "vault", write: true, groups: ["core", "core"] },
    ...PROTOTYPE_WORDS.map((word): AgentPermissions => ({ ...WHOLE, groups: [word] })),
  ];
  for (const permissions of bad) {
    assert(permissionsProblem(permissions, TREE) !== null, JSON.stringify(permissions));
  }
});

Deno.test("reachesNoFurther: an agent can give no more than it has", () => {
  // Anything lies within the whole vault with writes.
  for (const child of [WHOLE, READER, PROJECT, INNER, TRIP_ONLY]) {
    assert(reachesNoFurther(child, WHOLE, TREE));
  }
  // A reader cannot give writes; a project cannot give the vault; a board cannot give a project.
  assert(!reachesNoFurther(WHOLE, READER, TREE));
  assert(reachesNoFurther(READER, READER, TREE));
  assert(!reachesNoFurther(WHOLE, PROJECT, TREE));
  assert(reachesNoFurther(INNER, PROJECT, TREE), "a project inside the project");
  assert(!reachesNoFurther(PROJECT, INNER, TREE), "the project around it");
  assert(reachesNoFurther(TRIP_ONLY, PROJECT, TREE));
  assert(!reachesNoFurther({ reach: "boards", boards: [NOTES], write: true }, PROJECT, TREE));
  assert(!reachesNoFurther(INNER, TRIP_ONLY, TREE), "a project may grow past named boards");
});

Deno.test("reachesNoFurther: command groups are held to the caller's", () => {
  const some: AgentPermissions = { ...WHOLE, groups: ["core", "comments"] };
  assert(reachesNoFurther({ ...WHOLE, groups: ["core"] }, some, TREE));
  assert(!reachesNoFurther({ ...WHOLE, groups: ["core", "tables"] }, some, TREE));
  // Every group, the ones turned on later included, is wider than a list.
  assert(!reachesNoFurther(WHOLE, some, TREE));
  assert(reachesNoFurther(some, WHOLE, TREE));
});

Deno.test("reachScope: the dialog's reaches give the scopes they always did", () => {
  assertEquals(reachScope("vault", null, VAULT, TREE)?.boards, "all");
  assertEquals(reachScope("read", null, VAULT, TREE)?.readOnly, true);
  assertEquals(reachScope("board", TRIP, VAULT, TREE)?.boards, [TRIP]);
  assertEquals(reachScope("board", "01JB8Q0000000000000000GONE", VAULT, TREE), null);
  assertEquals(reachScope("project", "9@9", VAULT, TREE), null);
  assertEquals(permissionsOfReach("project", "1@1"), PROJECT);
});
