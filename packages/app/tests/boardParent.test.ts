/**
 * @module
 * Where a new board goes (ADR-0186): the named project, else the Unfiled project, made first
 * when the vault has none, and never a board with no parent.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { parentForNewBoard, unfiledProject } from "../src/boardParent.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * A tree entry with the fields these tests do not care about filled in.
 */
function entry(id: string, kind: "project" | "board", name: string, parent: string | null) {
  const made: TreeEntry = { id, kind, name, parent, index: 0, documentId: null };
  return made;
}

Deno.test("unfiledProject: the first top-level project called Unfiled, or null", () => {
  assertEquals(unfiledProject([]), null);
  const tree = [
    entry("1@1", "project", "Outer", null),
    entry("2@1", "project", "Unfiled", "1@1"),
    entry("3@1", "board", "Unfiled", null),
    entry("4@1", "project", "unfiled", null),
    entry("5@1", "project", "Unfiled", null),
    entry("6@1", "project", "Unfiled", null),
  ];
  assertEquals(unfiledProject(tree), "5@1");
  assertEquals(unfiledProject(tree.slice(0, 4)), null);
});

Deno.test("parentForNewBoard: a named project is used and nothing is made", async () => {
  let made = 0;
  const makeProject = () => {
    made++;
    return Promise.resolve("9@9");
  };
  assertEquals(await parentForNewBoard([], "1@1", makeProject), "1@1");
  assertEquals(made, 0);
});

Deno.test("parentForNewBoard: with no project, an existing Unfiled is reused", async () => {
  const tree = [entry("5@1", "project", "Unfiled", null)];
  const makeProject = () => Promise.reject(new Error("must not be made"));
  assertEquals(await parentForNewBoard(tree, null, makeProject), "5@1");
});

Deno.test("parentForNewBoard: with no project and no Unfiled, Unfiled is made once", async () => {
  const asked: string[] = [];
  const parent = await parentForNewBoard([entry("1@1", "project", "Work", null)], null, (name) => {
    asked.push(name);
    return Promise.resolve("7@1");
  });
  assertEquals(parent, "7@1");
  assertEquals(asked, ["Unfiled"]);
});

Deno.test("parentForNewBoard: when Unfiled cannot be made the board is refused, never parentless", async () => {
  await assertRejects(
    () => parentForNewBoard([], null, () => Promise.resolve(null)),
    InvalidOperationError,
    "needs a project",
  );
  await assertRejects(
    () => parentForNewBoard([], null, () => Promise.reject(new Error("the core refused"))),
    Error,
    "the core refused",
  );
});

Deno.test("parentForNewBoard: hostile: project names that are prototype words or markup are only names", async () => {
  await expectPrototypeUntouched(async () => {
    const tree = [
      ...PROTOTYPE_WORDS.map((word, index) => entry(`${index + 1}@1`, "project", word, null)),
      entry("90@1", "project", "<img src=x onerror=alert(1)>", null),
    ];
    assertEquals(unfiledProject(tree), null);
    let asked = 0;
    const parent = await parentForNewBoard(tree, null, () => {
      asked++;
      return Promise.resolve("99@1");
    });
    assertEquals([parent, asked], ["99@1", 1]);
  });
  assert(true);
});
