/**
 * @module
 * What an agent's permissions reach (#1558, ADR-0361): the scope the gateway holds a session to,
 * worked out from the vault's tree when the agent connects, whether a set of permissions holds
 * together, and whether one reaches no further than another, which an agent that makes or changes
 * agents is held to.
 *
 * - `vault` reaches every board; `project` the boards in the project and in every project inside
 *   it, as they are when the agent connects; `boards` the boards named that the vault still holds.
 * - `write` false gives a read-only scope.
 * - `groups` names the command groups the session may use; left out, every group.
 *
 * ```mermaid
 * flowchart LR
 *   PERMISSIONS["reach, project or boards, write, groups"] --> TREE["the vault's tree now"]
 *   TREE --> SCOPE["Scope: readOnly, boards, vault, groups"]
 *   CHILD["permissions asked for"] --> NARROWER{"reachesNoFurther than the caller's?"}
 *   NARROWER -->|"no"| REFUSED["refused by name"]
 * ```
 */
import { AGENT_GROUPS } from "@notorious/commands";
import type { AgentPermissions } from "@notorious/protocol";
import type { Scope } from "@notorious/mcp-gateway";

/**
 * The parts of a tree entry the permissions read.
 */
export interface AgentTreeEntry {
  readonly kind: string;
  readonly id: string;
  readonly parent: string | null;
  readonly documentId: string | null;
}

/**
 * What the dialog of an earlier version offered an agent, and what a remembered approval kept:
 * one board, one project, the whole vault, or reading every board.
 */
export type OfferedReach = "board" | "project" | "vault" | "read";

/**
 * The project `project` and every project inside it, or null when the vault has no such project.
 */
function projectsUnder(entries: readonly AgentTreeEntry[], project: string): Set<string> | null {
  if (!entries.some((entry) => entry.kind === "project" && entry.id === project)) return null;
  const under = new Set([project]);
  // Each pass takes in the projects one level further down; a tree is at most as deep as it is
  // long, so the passes end.
  for (let grew = true; grew;) {
    grew = false;
    for (const entry of entries) {
      if (entry.kind !== "project" || under.has(entry.id)) continue;
      if (entry.parent !== null && under.has(entry.parent)) {
        under.add(entry.id);
        grew = true;
      }
    }
  }
  return under;
}

/**
 * The boards in project `project` and the projects inside it, by document id, or null when the
 * vault has no such project.
 */
export function projectBoards(
  entries: readonly AgentTreeEntry[],
  project: string,
): string[] | null {
  const under = projectsUnder(entries, project);
  if (under === null) return null;
  return entries.flatMap((entry) =>
    entry.kind === "board" && entry.documentId !== null && entry.parent !== null &&
      under.has(entry.parent)
      ? [entry.documentId]
      : []
  );
}

/**
 * The boards of the vault, by document id.
 */
function vaultBoards(entries: readonly AgentTreeEntry[]): Set<string> {
  return new Set(
    entries.flatMap((entry) =>
      entry.kind === "board" && entry.documentId !== null ? [entry.documentId] : []
    ),
  );
}

/**
 * The boards permissions reach in a tree: "all" for the vault, else the board ids, those of a
 * project that is gone or boards no longer in the vault left out.
 */
export function boardsReached(
  permissions: AgentPermissions,
  entries: readonly AgentTreeEntry[],
): "all" | string[] {
  if (permissions.reach === "vault") return "all";
  if (permissions.reach === "project") {
    return projectBoards(entries, permissions.project ?? "") ?? [];
  }
  const known = vaultBoards(entries);
  return [...new Set(permissions.boards ?? [])].filter((board) => known.has(board));
}

/**
 * The scope permissions give in vault `vault` with the tree as it is now.
 */
export function scopeOf(
  permissions: AgentPermissions,
  vault: string,
  entries: readonly AgentTreeEntry[],
): Scope {
  return {
    readOnly: !permissions.write,
    boards: boardsReached(permissions, entries),
    vault,
    ...(permissions.groups === undefined ? {} : { groups: [...permissions.groups] }),
  };
}

/**
 * Why permissions do not hold together in a tree, in one plain sentence, or null when they do:
 * a project reach names one project the vault has and no boards, a boards reach names boards
 * the vault has and no project, a vault reach names neither, and every group is known, once.
 */
export function permissionsProblem(
  permissions: AgentPermissions,
  entries: readonly AgentTreeEntry[],
): string | null {
  const { reach, project, boards, groups } = permissions;
  if (reach === "vault" && (project !== undefined || boards !== undefined)) {
    return "An agent that reaches the whole vault names no project and no boards.";
  }
  if (reach === "project") {
    if (project === undefined || boards !== undefined) return "Choose one project for the agent.";
    if (projectsUnder(entries, project) === null) return "That project is not in this vault.";
  }
  if (reach === "boards") {
    if (boards === undefined || project !== undefined) return "Choose the boards for the agent.";
    const known = vaultBoards(entries);
    if (!boards.every((board) => known.has(board))) {
      return "A board you chose is not in this vault.";
    }
    if (new Set(boards).size !== boards.length) return "A board is named twice.";
  }
  if (groups !== undefined) {
    if (!groups.every((group) => AGENT_GROUPS.includes(group))) {
      return `A command group is not one of ${AGENT_GROUPS.join(", ")}.`;
    }
    if (new Set(groups).size !== groups.length) return "A command group is named twice.";
  }
  return null;
}

/**
 * Whether the boards `child` reaches lie within `parent`'s, for good: a project only inside a
 * project the parent reaches (it may grow), named boards only among the parent's boards now.
 */
function boardsWithin(
  child: AgentPermissions,
  parent: AgentPermissions,
  entries: readonly AgentTreeEntry[],
): boolean {
  if (parent.reach === "vault") return true;
  if (child.reach === "vault") return false;
  if (child.reach === "project") {
    if (parent.reach !== "project") return false;
    return projectsUnder(entries, parent.project ?? "")?.has(child.project ?? "") === true;
  }
  const reached = boardsReached(parent, entries);
  return reached === "all" || (child.boards ?? []).every((board) => reached.includes(board));
}

/**
 * Whether `child` reaches no further than `parent` in one vault's tree: no board the parent
 * cannot use, no writing when the parent only reads, and no command group the parent lacks.
 */
export function reachesNoFurther(
  child: AgentPermissions,
  parent: AgentPermissions,
  entries: readonly AgentTreeEntry[],
): boolean {
  if (child.write && !parent.write) return false;
  if (parent.groups !== undefined) {
    const allowed = parent.groups;
    if (child.groups === undefined || !child.groups.every((group) => allowed.includes(group))) {
      return false;
    }
  }
  return boardsWithin(child, parent, entries);
}

/**
 * What a reach the dialog offered gives, as permissions: reading is the whole vault read only,
 * a board or a project is that one with writes, the vault is every board with writes.
 */
export function permissionsOfReach(reach: OfferedReach, target: string | null): AgentPermissions {
  if (reach === "read") return { reach: "vault", write: false };
  if (reach === "vault") return { reach: "vault", write: true };
  if (reach === "board") return { reach: "boards", boards: [target ?? ""], write: true };
  return { reach: "project", project: target ?? "", write: true };
}

/**
 * The scope a reach the dialog offered gives in vault `vault`, or null when the board or the
 * project it names is not in the tree.
 */
export function reachScope(
  reach: OfferedReach,
  target: string | null,
  vault: string,
  entries: readonly AgentTreeEntry[],
): Scope | null {
  const permissions = permissionsOfReach(reach, target);
  return permissionsProblem(permissions, entries) === null
    ? scopeOf(permissions, vault, entries)
    : null;
}
