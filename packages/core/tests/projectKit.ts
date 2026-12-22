/**
 * @module
 * A board needs a parent project (ADR-0186), so a core test that only wants a board makes a
 * project for it first. These helpers do both steps.
 */
import type { AppCore } from "../src/appCore.ts";
import type { TreeChange } from "../src/vaultThread.ts";

/**
 * The id a project command answered, failing the test when it made none.
 */
function projectOf(answer: unknown): string {
  const created = typeof answer === "object" && answer !== null
    ? Reflect.get(answer, "created")
    : null;
  if (typeof created !== "string") throw new Error("the project was not made");
  return created;
}

/**
 * Makes a project called "Tests" and a board called `name` inside it, in the vault on screen or
 * in `vault`, and answers the tree change that made the board.
 */
export async function boardInProject(
  core: AppCore,
  name: string,
  vault: string | null = null,
): Promise<TreeChange> {
  const project = projectOf(await core.createProject("Tests", null, vault));
  return await core.createBoard(name, project, vault);
}

/**
 * Runs `vault.board.create` with `input` inside a new project called "Tests", as the person's
 * command does, and answers what the command answers.
 */
export async function runBoardCommand(
  core: AppCore,
  input: Readonly<Record<string, unknown>>,
  vault: string | null = null,
): Promise<Awaited<ReturnType<AppCore["runCommand"]>>> {
  const project = projectOf(
    await core.runCommand("vault.project.create", { name: "Tests" }, vault),
  );
  return await core.runCommand("vault.board.create", { ...input, parent: project }, vault);
}
