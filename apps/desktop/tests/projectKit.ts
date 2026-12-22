/**
 * @module
 * A board needs a parent project (ADR-0186), so a desktop test that only wants a board makes a
 * project for it first.
 */
import type { AppCore } from "@notorious/core";

/**
 * Makes a project called "Tests", then runs `vault.board.create` with `input` inside it, and
 * answers what the command answers.
 */
export async function runBoardCommand(
  core: AppCore,
  input: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const project = await core.runCommand("vault.project.create", { name: "Tests" });
  const created = typeof project === "object" && project !== null
    ? Reflect.get(project, "created")
    : null;
  if (typeof created !== "string") throw new Error("the project was not made");
  return await core.runCommand("vault.board.create", { ...input, parent: created });
}

/**
 * Makes a project called "Tests", then a board called `name` inside it, and answers the tree
 * change that made the board, whose `board` is its document id.
 */
export async function boardInProject(
  core: AppCore,
  name: string,
): Promise<Awaited<ReturnType<AppCore["createBoard"]>>> {
  const project = await core.createProject("Tests", null, null);
  const created = typeof project === "object" && project !== null
    ? Reflect.get(project, "created")
    : null;
  if (typeof created !== "string") throw new Error("the project was not made");
  return await core.createBoard(name, created, null);
}
