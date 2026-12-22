/**
 * @module
 * A board needs a parent project (ADR-0186), so a test that only wants a board makes a project
 * for it first.
 */

/**
 * The part of a vault service these helpers use.
 */

/**
 * Makes a project called "Tests" and a board called `name` inside it, and answers the tree change
 * that made the board.
 */
export async function newBoard<Change>(
  vault: {
    createProject(
      name: string,
      parent: string | null,
    ): Promise<{ readonly created: string | null }>;
    createBoard(name: string, parent: string | null): Promise<Change>;
  },
  name: string,
): Promise<Change> {
  const project = (await vault.createProject("Tests", null)).created;
  if (project === null) throw new Error("the project was not made");
  return await vault.createBoard(name, project);
}
