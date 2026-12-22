/**
 * @module
 * The first run's project is made once however often Continue is pressed (#2297): a retry after
 * "The vault restarted before it answered" finds the project the first try made, and the board in
 * it, and makes only what is missing; a project of another name is a new one.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { InvalidOperationError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import { firstProjectMaker } from "../src/firstProject.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * A vault's tree that answers each call as the core does, with a switch to lose a reply: the work
 * is done and the call then fails as `vault.restarted`.
 */
function fakeVault() {
  const entries: TreeEntry[] = [];
  const calls: string[] = [];
  // What each coming call does: "ok" answers, a name loses that call's answer after doing it.
  const lose: { next: string[] } = { next: [] };
  const refuse = () =>
    new InvalidOperationError({
      code: "vault.restarted",
      message: "The vault restarted before it answered. Try again.",
    });
  const ports = {
    entries: (): readonly TreeEntry[] => entries,
    // Each call does its work first, as the vault does, and then answers or loses its answer.
    makeProject: (name: string) => {
      calls.push(`project ${name}`);
      const id = `${entries.length + 1}@1`;
      entries.push({ id, kind: "project", name, parent: null, index: 0, documentId: null });
      return lose.next.shift() === "project" ? Promise.reject(refuse()) : Promise.resolve(id);
    },
    makeBoard: (parent: string) => {
      calls.push(`board in ${parent}`);
      const id = `${entries.length + 1}@1`;
      entries.push({ id, kind: "board", name: "Board", parent, index: 0, documentId: null });
      return lose.next.shift() === "board" ? Promise.reject(refuse()) : Promise.resolve(id);
    },
  };
  return { ports, entries, calls, lose };
}

Deno.test("first project: a retry after a lost answer finds the project and makes one", async () => {
  const vault = fakeVault();
  const make = firstProjectMaker(vault.ports);
  vault.lose.next.push("project");
  await assertRejects(() => make("Trip"), InvalidOperationError);
  // The project exists though the person was told to try again.
  assertEquals(vault.entries.filter((entry) => entry.kind === "project").length, 1);
  const board = await make("Trip");
  assertEquals(vault.entries.filter((entry) => entry.kind === "project").length, 1);
  assertEquals(vault.entries.find((entry) => entry.id === board)?.kind, "board");
  assertEquals(vault.calls, ["project Trip", "board in 1@1"]);
});

Deno.test("first project: a board lost the same way is found, and made once", async () => {
  const vault = fakeVault();
  const make = firstProjectMaker(vault.ports);
  vault.lose.next.push("ok", "board");
  await assertRejects(() => make("Trip"), InvalidOperationError);
  const first = await make("Trip");
  assertEquals(vault.entries.filter((entry) => entry.kind === "board").length, 1);
  assertEquals(await make("Trip"), first, "pressing again after success finds the same board");
  assertEquals(vault.calls, ["project Trip", "board in 1@1"]);
});

Deno.test("first project: the project's id is remembered when the tree has not caught up", async () => {
  const vault = fakeVault();
  // The page's tree is behind: it shows nothing, but the run made the project and knows its id.
  const none: readonly TreeEntry[] = [];
  const behind = { ...vault.ports, entries: () => none };
  const make = firstProjectMaker(behind);
  vault.lose.next.push("ok", "board");
  await assertRejects(() => make("Trip"), InvalidOperationError);
  await make("Trip");
  assertEquals(vault.entries.filter((entry) => entry.kind === "project").length, 1);
});

Deno.test("first project: another name is another project, and look-alike names are not the same", async () => {
  const vault = fakeVault();
  const make = firstProjectMaker(vault.ports);
  await make("Trip");
  await make("Trip ");
  await make("trip");
  await make("Trіp");
  assertEquals(vault.entries.filter((entry) => entry.kind === "project").length, 4);
  for (const word of PROTOTYPE_WORDS) await make(word);
  assertEquals(
    vault.entries.filter((entry) => entry.kind === "project").length,
    4 + PROTOTYPE_WORDS.length,
  );
});
