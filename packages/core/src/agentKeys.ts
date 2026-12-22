/**
 * @module
 * Agents added by name, with permissions and a key (#1558, ADR-0361): the agent commands as the
 * core runs them, for the person or for an agent, and the access check the MCP endpoint asks for
 * every connection.
 *
 * The person may make and change any agent of the vault they look at. An agent may run the agent
 * commands only with a key of its own, and only on agents that reach no further than its own
 * permissions, kept with its key, say (never the wider scope a person may have allowed it for one
 * session): it cannot mint a key wider than its own. Every change to an agent but its creation
 * ends its sessions at once, so a narrower scope, a new name, a new key or a revocation holds from
 * the next request.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Client as MCP client
 *   participant Gateway
 *   participant Keys as Core (agent keys)
 *   Client->>Gateway: initialize, Authorization: Bearer key
 *   Gateway->>Keys: access(key)
 *   Keys->>Keys: hash and compare, then the scope from the tree
 *   Keys-->>Gateway: name, scope, agent id; or a refusal
 *   Gateway-->>Client: the session, or 401 and why
 *   Note over Keys,Gateway: revoke, narrow, rename or new key
 *   Keys->>Gateway: closeAgents(agent id)
 * ```
 */
import {
  AGENT_CONTENT_RUN,
  AGENT_CONTENT_WINDOW,
  AGENT_CREATE_INPUT,
  AGENT_INPUT,
  AGENT_MCP_MODE_COMMAND,
  AGENT_MCP_MODE_INPUT,
  AGENT_PERMISSIONS_INPUT,
  AGENT_RENAME_INPUT,
  isAgentCommand,
} from "@notorious/commands";
import {
  type Access,
  type AccessRefused,
  DEFAULT_MCP_PORT,
  MCP_PATH,
  type RunnerScope,
  type SessionAgent,
  type VaultRunner,
} from "@notorious/mcp-gateway";
import {
  AGENT_KEY_REFUSAL_MESSAGES,
  type AgentPermissions,
  type AgentView,
  type McpMode,
} from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  type AgentTreeEntry,
  permissionsProblem,
  reachesNoFurther,
  scopeOf,
} from "./agentPermissions.ts";
import { type AgentKeyStore, type KeptAgent, viewOf } from "./agentKeyStore.ts";
import { type AgentContentViews, agentContentWindow } from "./agentContentReads.ts";
import { agentContentRun, type AgentContentRuns } from "./agentContentWrites.ts";
import { refuseContentOutsideGroups } from "./contentAddGroups.ts";

/**
 * Who runs an agent command: the person, or an agent by the id of its key (null for an agent with
 * no key of its own, which is refused).
 */
export type AgentCaller = { readonly person: true } | { readonly agent: string | null };

/**
 * The person, as an agent command's caller.
 */
export const PERSON: AgentCaller = Object.freeze({ person: true });

/**
 * What the agent commands answer.
 */
export type AgentCommandAnswer =
  | { readonly agents: readonly AgentView[] }
  | { readonly agent: AgentView }
  | { readonly agent: AgentView; readonly key: string; readonly url: string }
  | { readonly revoked: string };

/**
 * What the agent commands need from the core.
 */
export interface AgentKeysHost {
  /**
   * The tree of vault `vault`, attached again when it was let go. Throws when this device does
   * not know the vault.
   */
  entries(vault: string): Promise<readonly AgentTreeEntry[]>;
  /**
   * The endpoint's sessions, or null while there is no endpoint: ending an agent's sessions
   * releases its locks, and `url` is the address a key is for.
   */
  sessions(): AgentEndpointSessions | null;
}

/**
 * What the agent commands ask of the endpoint.
 */
export interface AgentEndpointSessions {
  closeAgents(revoked: (agent: SessionAgent) => boolean): Promise<number>;
  /**
   * Moves agent `agent`'s sessions to `mode` and tells each client to list its tools again,
   * keeping them connected (ADR-0413); answers how many were moved.
   */
  setAgentMode?(agent: string, mode: McpMode): number;
  readonly url?: string;
}

/**
 * The endpoint's address when the core is told none: the gateway's own port on this computer.
 */
export const DEFAULT_AGENT_URL = `http://127.0.0.1:${DEFAULT_MCP_PORT}${MCP_PATH}`;

/**
 * What runs the vault commands that are not agent commands for an agent.
 */
export interface OtherVaultCommands {
  runAgentCommand(
    command: string,
    input: unknown,
    vault: string | null,
    scope?: RunnerScope | null,
    agent?: string | null,
  ): Promise<unknown>;
  /**
   * The content views an agent's content read opens its window through (#1677); without them,
   * every content read is refused.
   */
  readonly contentViews?: AgentContentViews;
  /**
   * What an agent's plugin command on a pointed block's content runs through (#1668); without it,
   * every such command is refused.
   */
  readonly contentRuns?: AgentContentRuns;
}

/**
 * A vault runner for agents (ADR-0361): the agent commands run here for the agent whose key
 * started the session, the gateway's window of a block's content through the content views
 * (`AGENT_CONTENT_WINDOW`, which no command is named, so no page reaches it), and every other
 * vault command through `others`.
 */
export function keyedVaultRunner(
  keys: Pick<AgentKeys, "run">,
  others: OtherVaultCommands,
): VaultRunner {
  return (command, input, vault, agent, scope = null) => {
    if (isAgentCommand(command)) return keys.run(command, input, vault ?? "", { agent });
    if (command === AGENT_CONTENT_RUN) {
      const runs = others.contentRuns;
      if (runs === undefined) return Promise.reject(notAllowed("content cannot be changed here"));
      return agentContentRun(runs, input, agent, scope?.ticket ?? null);
    }
    if (command !== AGENT_CONTENT_WINDOW) {
      // A command that makes a plugin's content needs the plugin's group, as reading it does.
      return Promise.resolve().then(() => {
        refuseContentOutsideGroups(command, input, scope?.groups ?? null);
        return others.runAgentCommand(command, input, vault, scope, agent);
      });
    }
    const views = others.contentViews;
    if (views === undefined) {
      return Promise.reject(notAllowed("content cannot be read by agents here"));
    }
    return agentContentWindow(views, input);
  };
}

/**
 * The refusal for an agent that may not run the agent commands, or not on this agent.
 */
function notAllowed(message: string): InvalidOperationError {
  return new InvalidOperationError({ message, context: { what: "agent" } });
}

/**
 * The agent commands and the endpoint's access check over the kept agents.
 */
export class AgentKeys {
  readonly #store: AgentKeyStore;
  readonly #host: AgentKeysHost;

  constructor(store: AgentKeyStore, host: AgentKeysHost) {
    this.#store = store;
    this.#host = host;
  }

  /**
   * Who a connection's key says it is, and what it may reach now; or why it is refused. A key
   * whose vault this device no longer knows is refused too.
   */
  async access(token: string | null): Promise<Access | AccessRefused> {
    const checked = await this.#store.verify(token);
    if ("refused" in checked) {
      return { refused: checked.refused, message: AGENT_KEY_REFUSAL_MESSAGES[checked.refused] };
    }
    const { agent } = checked;
    // A vault this device no longer knows is expected; any other failure is logged too.
    const entries = await this.#host.entries(agent.vault)
      .catch((error) => loggedFallback(error, null, "core", NotFoundError));
    if (entries === null) {
      return {
        refused: "vault_unavailable",
        message: AGENT_KEY_REFUSAL_MESSAGES.vault_unavailable,
      };
    }
    const scope = scopeOf(agent.permissions, agent.vault, entries);
    return { name: agent.name, agent: agent.id, scope, mcpMode: agent.mcpMode };
  }

  /**
   * Runs agent command `name` in vault `vault` for `caller`, its input read again here.
   */
  async run(
    name: string,
    input: unknown,
    vault: string,
    caller: AgentCaller,
  ): Promise<AgentCommandAnswer> {
    const limit = await this.#limitOf(caller, vault);
    const entries = await this.#host.entries(vault);
    switch (name) {
      case "vault.agent.list": {
        const agents = await this.#store.list(vault);
        const shown = agents.filter((agent) => this.#within(agent.permissions, limit, entries));
        return { agents: shown.map(viewOf) };
      }
      case "vault.agent.create": {
        const read = AGENT_CREATE_INPUT.read(input, "input");
        this.#checkPermissions(read.permissions, limit, entries);
        const made = await this.#store.create(vault, read.name, read.permissions);
        return { agent: viewOf(made.agent), key: made.key, url: this.#url() };
      }
      case AGENT_MCP_MODE_COMMAND:
        return await this.#setMode(input, vault, limit);
      default:
        return await this.#change(name, input, vault, limit, entries);
    }
  }

  /**
   * Runs an agent command that changes one agent, and ends that agent's sessions.
   */
  async #change(
    name: string,
    input: unknown,
    vault: string,
    limit: AgentPermissions | null,
    entries: readonly AgentTreeEntry[],
  ): Promise<AgentCommandAnswer> {
    const { agent: id } = AGENT_INPUT.read({ agent: ownField(input, "agent") }, "input");
    const target = await this.#store.get(id, vault);
    if (!this.#within(target.permissions, limit, entries)) {
      throw notAllowed("This agent reaches further than you do, so you cannot change it.");
    }
    const answer = await this.#apply(name, input, target, limit, entries);
    await this.#host.sessions()?.closeAgents((agent) => agent.agent === id);
    return answer;
  }

  /**
   * The change itself, once the caller may make it.
   */
  async #apply(
    name: string,
    input: unknown,
    target: KeptAgent,
    limit: AgentPermissions | null,
    entries: readonly AgentTreeEntry[],
  ): Promise<AgentCommandAnswer> {
    switch (name) {
      case "vault.agent.rename": {
        const read = AGENT_RENAME_INPUT.read(input, "input");
        return { agent: viewOf(await this.#store.rename(target.id, target.vault, read.name)) };
      }
      case "vault.agent.permissions": {
        // The new permissions are held to the caller's as a new agent's are.
        const read = AGENT_PERMISSIONS_INPUT.read(input, "input");
        this.#checkPermissions(read.permissions, limit, entries);
        const changed = await this.#store.setPermissions(target.id, target.vault, read.permissions);
        return { agent: viewOf(changed) };
      }
      case "vault.agent.key": {
        // The old key is refused from the moment the new hash is kept.
        const made = await this.#store.newKey(target.id, target.vault);
        return { agent: viewOf(made.agent), key: made.key, url: this.#url() };
      }
      case "vault.agent.revoke":
        // The id is kept as revoked, so its key is refused by that name.
        await this.#store.revoke(target.id, target.vault);
        return { revoked: target.id };
      default:
        throw new ArgumentError({
          message: `${name.slice(0, 64)} is not an agent command`,
          context: { argument: "command" },
        });
    }
  }

  /**
   * Sets an agent's MCP mode, the person's alone, and moves its sessions to it without ending
   * them: the mode changes which tools are offered, never what the agent may reach.
   */
  async #setMode(
    input: unknown,
    vault: string,
    limit: AgentPermissions | null,
  ): Promise<AgentCommandAnswer> {
    if (limit !== null) throw notAllowed("Only the person chooses how an agent is offered tools.");
    const read = AGENT_MCP_MODE_INPUT.read(input, "input");
    const changed = await this.#store.setMcpMode(read.agent, vault, read.mode);
    this.#host.sessions()?.setAgentMode?.(read.agent, read.mode);
    return { agent: viewOf(changed) };
  }

  /**
   * The address a key is for.
   */
  #url(): string {
    return this.#host.sessions()?.url ?? DEFAULT_AGENT_URL;
  }

  /**
   * The permissions a caller is held within: none for the person, its own for an agent with a
   * key of its own in this vault. Any other agent is refused.
   */
  async #limitOf(caller: AgentCaller, vault: string): Promise<AgentPermissions | null> {
    if ("person" in caller) return null;
    const own =
      "Only the person, or an agent with a key of its own in this vault, can manage agents.";
    if (caller.agent === null) throw notAllowed(own);
    const agents = await this.#store.list(vault);
    const self = agents.find((agent) => agent.id === caller.agent);
    if (self === undefined) throw notAllowed(own);
    return self.permissions;
  }

  /**
   * Whether `permissions` lie within `limit` (always, with no limit).
   */
  #within(
    permissions: AgentPermissions,
    limit: AgentPermissions | null,
    entries: readonly AgentTreeEntry[],
  ): boolean {
    return limit === null || reachesNoFurther(permissions, limit, entries);
  }

  /**
   * Refuses permissions that do not hold together in the vault, or that reach past `limit`.
   */
  #checkPermissions(
    permissions: AgentPermissions,
    limit: AgentPermissions | null,
    entries: readonly AgentTreeEntry[],
  ): void {
    const problem = permissionsProblem(permissions, entries);
    if (problem !== null) {
      throw new ArgumentError({ message: problem, context: { argument: "permissions" } });
    }
    if (!this.#within(permissions, limit, entries)) {
      throw notAllowed("You cannot give an agent more than you may do yourself.");
    }
  }
}
