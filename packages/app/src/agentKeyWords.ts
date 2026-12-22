/**
 * @module
 * What Settings, Agents works out about an agent added by name (#1558, ADR-0361), apart from how
 * it is drawn: the form's draft and the permissions it sends, what a row says the agent reaches,
 * and the MCP configuration to paste for each kind of client. The configurations hold the key,
 * so they are made only for the dialog that shows it once, and kept nowhere.
 *
 * ```mermaid
 * flowchart LR
 *   AGENT["AgentView"] --> DRAFT["draftOf"]
 *   DRAFT -->|"the form"| CHECKED["permissionsOfDraft: permissions, or the reason"]
 *   CHECKED -->|"vault.agent.create, vault.agent.permissions"| CORE["Core"]
 *   CORE -->|"key, url, once"| CONFIGS["mcpConfigs: Claude Code, Claude Desktop, HTTP"]
 * ```
 */
import { AGENT_GROUPS } from "@notorious/commands";
import {
  type AgentPermissions,
  type AgentView,
  DEFAULT_MCP_MODE,
  type McpMode,
} from "@notorious/protocol";
import type { MessageId } from "./messages/english.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The name an agent's MCP client gives the Notorious server in its configuration.
 */
export const SERVER_NAME = "notorious";

/**
 * How far an agent reaches, as the form offers it.
 */
export type ReachChoice = "vault" | "project" | "boards";

/**
 * The form's state: what the person has chosen so far.
 */
export interface AgentDraft {
  readonly name: string;
  readonly reach: ReachChoice;
  readonly project: string | null;
  readonly boards: readonly string[];
  readonly write: boolean;
  /**
   * True for every command group, the ones a plugin turned on later included.
   */
  readonly allGroups: boolean;
  readonly groups: readonly string[];
  /**
   * How the agent is offered the commands (ADR-0413).
   */
  readonly mode: McpMode;
}

/**
 * The draft a new agent starts from, or the one an agent's permissions give.
 */
export function draftOf(agent?: AgentView): AgentDraft {
  if (agent === undefined) {
    return {
      name: "",
      reach: "vault",
      project: null,
      boards: [],
      write: true,
      allGroups: true,
      groups: ["core"],
      mode: DEFAULT_MCP_MODE,
    };
  }
  const { permissions } = agent;
  return {
    name: agent.name,
    reach: permissions.reach,
    project: permissions.project ?? null,
    boards: permissions.boards ?? [],
    write: permissions.write,
    allGroups: permissions.groups === undefined,
    groups: permissions.groups ?? ["core"],
    mode: agent.mcpMode,
  };
}

/**
 * The permissions a draft sends, or the message saying what is missing: a project for a project,
 * a board for chosen boards, and a group when only some groups are chosen.
 */
export function permissionsOfDraft(
  draft: AgentDraft,
): { readonly ok: true; readonly permissions: AgentPermissions } | {
  readonly ok: false;
  readonly reason: MessageId;
} {
  const groups = draft.allGroups
    ? {}
    : { groups: AGENT_GROUPS.filter((group) => draft.groups.includes(group)) };
  if (!draft.allGroups && (groups.groups ?? []).length === 0) {
    return { ok: false, reason: "agentKeys.needGroups" };
  }
  if (draft.reach === "project") {
    if (draft.project === null) return { ok: false, reason: "agentKeys.needProject" };
    return {
      ok: true,
      permissions: { reach: "project", project: draft.project, write: draft.write, ...groups },
    };
  }
  if (draft.reach === "boards") {
    if (draft.boards.length === 0) return { ok: false, reason: "agentKeys.needBoards" };
    return {
      ok: true,
      permissions: {
        reach: "boards",
        boards: [...new Set(draft.boards)],
        write: draft.write,
        ...groups,
      },
    };
  }
  return { ok: true, permissions: { reach: "vault", write: draft.write, ...groups } };
}

/**
 * The mode a radio group handed back, or null for anything else.
 */
export function readModeChoice(value: unknown): McpMode | null {
  return value === "tools" || value === "code" ? value : null;
}

/**
 * What a row says after the scope: that the agent needs a key, and that it is in Code Mode, each
 * when it holds, joined as the row joins its parts; undefined when neither does.
 */
export function rowStatus(
  agent: AgentView,
  words: { readonly needsKey: string; readonly code: string },
): string | undefined {
  const parts = [agent.keyed ? null : words.needsKey, agent.mcpMode === "code" ? words.code : null]
    .filter((part): part is string => part !== null);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/**
 * What a row says an agent reaches, as the kit's AgentRow takes it: read only, the whole vault,
 * a project by its name, or one board by its name and several by how many.
 */
export function rowScope(
  permissions: AgentPermissions,
  entries: readonly TreeEntry[],
): { readonly scope: "board" | "project" | "vault" | "read"; readonly scopeTarget?: string } {
  if (permissions.reach === "vault") return { scope: permissions.write ? "vault" : "read" };
  if (permissions.reach === "project") {
    const project = entries.find((entry) =>
      entry.kind === "project" && entry.id === permissions.project
    );
    return project === undefined
      ? { scope: "project" }
      : { scope: "project", scopeTarget: project.name };
  }
  const boards = permissions.boards ?? [];
  const first = entries.find((entry) => entry.kind === "board" && entry.documentId === boards[0]);
  if (boards.length === 1 && first !== undefined) {
    return { scope: "board", scopeTarget: first.name };
  }
  return { scope: "board", scopeTarget: String(boards.length) };
}

/**
 * The configurations a key goes in, each ready to paste: the command that adds the server to
 * Claude Code, the entry for Claude Desktop's `claude_desktop_config.json` (a bridge that adds
 * the header, since Claude Desktop starts local servers as programs), and the entry for a client
 * that speaks MCP over HTTP and takes headers.
 */
export function mcpConfigs(url: string, key: string): {
  readonly claudeCode: string;
  readonly claudeDesktop: string;
  readonly http: string;
} {
  const bearer = `Bearer ${key}`;
  const claudeCode =
    `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: ${bearer}"`;
  const claudeDesktop = JSON.stringify(
    {
      mcpServers: {
        [SERVER_NAME]: {
          command: "npx",
          args: ["mcp-remote", url, "--header", "Authorization:${NOTORIOUS_AUTH}"],
          env: { NOTORIOUS_AUTH: bearer },
        },
      },
    },
    null,
    2,
  );
  const http = JSON.stringify(
    {
      mcpServers: { [SERVER_NAME]: { type: "http", url, headers: { Authorization: bearer } } },
    },
    null,
    2,
  );
  return { claudeCode, claudeDesktop, http };
}
