/**
 * @module
 * What `board_list` names of projects to an agent (#3970): every project for a key of the whole
 * vault, and for a key of some boards only the projects that hold them, with no id outside its
 * reach.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { projectsFor, type ProjectSummary } from "../src/boardDirectory.ts";

const PROJECTS: readonly ProjectSummary[] = [
  { id: "1@1", name: "Trips", parent: null, boards: ["A", "B"] },
  { id: "2@1", name: "Budgets", parent: "1@1", boards: ["C"] },
  { id: "3@1", name: "Secret", parent: null, boards: ["D"] },
  { id: "4@1", name: "Empty", parent: "3@1", boards: [] },
];

Deno.test("projectsFor: a key of the whole vault sees every project, empty ones too", () => {
  assertEquals(projectsFor("all", PROJECTS), PROJECTS);
  assertEquals(projectsFor("all", []), []);
});

Deno.test("projectsFor: a key of some boards sees only the projects holding them, and only those boards", () => {
  assertEquals(projectsFor(["A"], PROJECTS), [
    { id: "1@1", name: "Trips", parent: null, boards: ["A"] },
  ]);
  const both = projectsFor(["B", "C"], PROJECTS);
  assertEquals(both.map((project) => project.id), ["1@1", "2@1"]);
  assertEquals(both[1]?.parent, "1@1");
});

Deno.test("projectsFor: a parent the key does not see reads as the top, and none is named that it may not use", () => {
  assertEquals(projectsFor(["C"], PROJECTS), [
    { id: "2@1", name: "Budgets", parent: null, boards: ["C"] },
  ]);
  assertEquals(projectsFor([], PROJECTS), []);
  assertEquals(projectsFor(["Z"], PROJECTS), []);
  const text = JSON.stringify(projectsFor(["A"], PROJECTS));
  for (const hidden of ["Secret", "Budgets", "3@1", '"D"']) {
    assertEquals(text.includes(hidden), false);
  }
});

Deno.test("projectsFor: prototype-looking ids are ordinary keys", () => {
  for (const word of PROTOTYPE_WORDS) {
    const projects: ProjectSummary[] = [{ id: word, name: word, parent: word, boards: [word] }];
    assertEquals(projectsFor([word], projects), [
      { id: word, name: word, parent: word, boards: [word] },
    ]);
    assertEquals(projectsFor(["other"], projects), []);
    assertEquals(projectsFor([], projects), []);
  }
});
