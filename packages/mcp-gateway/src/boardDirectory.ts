/**
 * @module
 * What an agent learns from `board_list` (#3970): the boards it may use and the projects they sit
 * in, each project with its id, so an agent asked to put a board in an existing project can name
 * it to `vault_board_create` instead of making a new one to see an id. The host answers with the
 * vault's own lists; the gateway narrows them to the agent's scope here, so a project that holds
 * no board the agent may use is never named to it, and a project's parent it may not see reads as
 * the top of the vault.
 *
 * ```mermaid
 * flowchart LR
 *   HOST["BoardDirectory: boards, projects"] --> NARROW["projectsFor: the agent's scope"]
 *   NARROW -->|"whole vault"| ALL["every project, each with its boards"]
 *   NARROW -->|"some boards"| SOME["only projects holding a board it may use"]
 *   ALL & SOME --> ANSWER["board_list: boards and projects"]
 * ```
 */
import type { VaultBoards } from "@notorious/commands";

/**
 * What the `board_list` tool says it does.
 */
export const LIST_DESCRIPTION = "Lists the boards you may use, with their ids and names, and the " +
  "projects they sit in, each with its id (the `parent` a new board is made in), the ids of the " +
  "boards in it that you may use, and the id of the project it sits in (null at the top of the " +
  "vault). A key limited to some boards is told only of the projects that hold those boards.";

/**
 * A board an agent may use, as `board_list` shows it.
 */
export interface BoardSummary {
  readonly id: string;
  readonly name: string;
}

/**
 * A project of the vault as the host knows it: its tree id, name, the project it sits in (null at
 * the top of the vault) and the ids of the boards directly in it.
 */
export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly parent: string | null;
  readonly boards: readonly string[];
}

/**
 * Where the gateway finds the vault's boards.
 */
export interface BoardDirectory {
  /**
   * The boards of `vault`, the one the agent's scope names (null when it names none).
   */
  list(vault: string | null): readonly BoardSummary[] | Promise<readonly BoardSummary[]>;
  /**
   * The projects of `vault`, each with the boards directly in it, in the order the vault shows
   * them. Without it, `board_list` answers no projects.
   */
  projects?(vault: string | null): readonly ProjectSummary[] | Promise<readonly ProjectSummary[]>;
  /**
   * The boards of `vault` with their projects and Recently deleted, which a board link's read
   * resolves its target against (ADR-0072). Without it, the boards `list` gives stand for the
   * vault, each at the top of it.
   */
  vaultBoards?(vault: string | null): VaultBoards | Promise<VaultBoards>;
}

/**
 * The projects an agent may be told of: every project for a scope of the whole vault; for a scope
 * of some boards, only the projects that directly hold one of them, listing only those boards. A
 * parent the agent is not shown is left as null, so no id outside its reach is named. A project
 * and a board are matched by id with a `Map` and a `Set`, so an id such as `__proto__` is an
 * ordinary key.
 */
export function projectsFor(
  allowed: "all" | readonly string[],
  projects: readonly ProjectSummary[],
): ProjectSummary[] {
  const mayUse = allowed === "all" ? null : new Set(allowed);
  const visible = projects.flatMap((project) => {
    const boards = mayUse === null
      ? [...project.boards]
      : project.boards.filter((board) => mayUse.has(board));
    return mayUse === null || boards.length > 0 ? [{ project, boards }] : [];
  });
  const shown = new Set(visible.map((entry) => entry.project.id));
  return visible.map(({ project, boards }) => ({
    id: project.id,
    name: project.name,
    parent: project.parent !== null && shown.has(project.parent) ? project.parent : null,
    boards,
  }));
}
