/**
 * @module
 * The commands that add agents by name, with permissions and an API key (#1558, ADR-0361). The
 * person runs them from Settings, Agents; an agent with a key of its own whose scope is the whole
 * vault is offered them as MCP tools, and may make or change only agents that reach no further
 * than it does. They belong to the core, as every command of the core plugins does, and form a
 * command group of their own, `agents`, so an agent can be let use the board without them.
 *
 * A command group is the plugin that owns a command, or `core` for a command no optional plugin
 * owns (ADR-0357); an agent's permissions may name the groups it may use.
 */
import { pluginOfCommand, PLUGINS } from "@notorious/plugins";
import { AGENT_ID, AGENT_NAME, AGENT_PERMISSIONS, MCP_MODE } from "@notorious/protocol";
import type { AppCommand, VaultCommand } from "./registry.ts";
import { object, type Schema } from "./schema.ts";

/**
 * The start every agent command's name shares.
 */
export const AGENT_COMMAND_PREFIX = "vault.agent.";

/**
 * The group of the commands no optional plugin owns.
 */
export const CORE_GROUP = "core";

/**
 * Every command group an agent's permissions may name: `core`, then `agents`, then each optional
 * plugin's id in Labs' order. The core plugins own no command of their own (ADR-0357).
 */
export const AGENT_GROUPS: readonly string[] = Object.freeze([
  "core",
  "agents",
  ...PLUGINS.filter((plugin) => !plugin.core).map((plugin) => plugin.id),
]);

/**
 * The group of the agent commands.
 */
export const AGENTS_GROUP = "agents";

/**
 * The group a command belongs to: `agents` for the agent commands, else the plugin that owns it,
 * or `core` when no plugin does.
 */
export function commandGroup(name: string): string {
  if (name.startsWith(AGENT_COMMAND_PREFIX)) return AGENTS_GROUP;
  return pluginOfCommand(name) ?? CORE_GROUP;
}

/**
 * The command that sets an agent's MCP mode (ADR-0413): an app command, so no agent is ever
 * offered it, and the person alone chooses how an agent is offered the commands.
 */
export const AGENT_MCP_MODE_COMMAND = "app.agent.mcp_mode.set";

/**
 * Whether `name` is one of the agent commands, the person's MCP mode command included: each runs
 * on the kept agents, for the person or for an agent with a key of its own.
 */
export function isAgentCommand(name: unknown): boolean {
  return typeof name === "string" &&
    (name.startsWith(AGENT_COMMAND_PREFIX) || name === AGENT_MCP_MODE_COMMAND);
}

/**
 * Builds one agent command.
 */
function agentCommand<Input>(
  name: string,
  title: string,
  description: string,
  effect: "read" | "write",
  input: Schema<Input>,
): VaultCommand<Input> {
  return { kind: "vault", name, title, description, effect, input };
}

/**
 * What an agent called by another agent may never reach past, said once for every description.
 */
const NARROWER = "An agent may only make or change agents that reach no further than it does: " +
  "the same vault, no board it cannot use, no writing when it only reads, no group it lacks.";

/**
 * What `vault.agent.create` takes: the agent's name and its permissions.
 */
export const AGENT_CREATE_INPUT = object({ name: AGENT_NAME, permissions: AGENT_PERMISSIONS });

/**
 * What `vault.agent.rename` takes: the agent, by id, and its new name.
 */
export const AGENT_RENAME_INPUT = object({ agent: AGENT_ID, name: AGENT_NAME });

/**
 * What `vault.agent.permissions` takes: the agent, by id, and its new permissions.
 */
export const AGENT_PERMISSIONS_INPUT = object({ agent: AGENT_ID, permissions: AGENT_PERMISSIONS });

/**
 * What `vault.agent.key` and `vault.agent.revoke` take: the agent, by id.
 */
export const AGENT_INPUT = object({ agent: AGENT_ID });

/**
 * What `app.agent.mcp_mode.set` takes: the agent, by id, and its mode.
 */
export const AGENT_MCP_MODE_INPUT = object({ agent: AGENT_ID, mode: MCP_MODE });

/**
 * The person's agent commands: setting an agent's MCP mode.
 */
export const AGENT_APP_COMMANDS: readonly AppCommand[] = [
  {
    kind: "app",
    name: AGENT_MCP_MODE_COMMAND,
    title: "Set an agent's MCP mode",
    description: "Sets how an agent's MCP client is offered the commands: `tools`, one tool per " +
      "command, or `code`, four tools that run one TypeScript script against a typed API of the " +
      "same commands (ADR-0413). Its sessions stay connected and are told to list their tools " +
      "again; the server's name and address stay the same, so no client is set up again. It is " +
      "the person's alone: no agent is offered it.",
    effect: "write",
    input: AGENT_MCP_MODE_INPUT,
  },
];

/**
 * The agent commands.
 */
export const AGENT_KEY_COMMANDS: readonly VaultCommand[] = [
  agentCommand(
    "vault.agent.create",
    "Add an agent",
    "Adds an agent to the vault with a name and permissions, and answers its key and the MCP " +
      "endpoint's address. The key is shown this once; only a salted hash of it is kept. The " +
      "agent's MCP client sends it as `Authorization: Bearer <key>`. `permissions.reach` is " +
      "`vault` (every board), `project` (with `project`, the boards in it when the agent " +
      "connects) or `boards` (with `boards`); `write` false lets it only read; `groups` names " +
      "the command groups it may use (`core`, `agents` or an optional plugin's id), every group " +
      `when left out. ${NARROWER}`,
    "write",
    AGENT_CREATE_INPUT,
  ),
  agentCommand(
    "vault.agent.list",
    "List agents",
    "Lists the vault's agents with their names and permissions, and whether each has a key. " +
      "No key is ever listed. An agent is listed only the agents that reach no further than it.",
    "read",
    object({}),
  ),
  agentCommand(
    "vault.agent.rename",
    "Rename an agent",
    "Gives an agent a new name. Its sessions end, so its next connection works under the new " +
      `name. ${NARROWER}`,
    "write",
    AGENT_RENAME_INPUT,
  ),
  agentCommand(
    "vault.agent.permissions",
    "Change an agent's permissions",
    "Replaces what an agent may reach and do. Its sessions end at once, so it connects again " +
      `with the new permissions. ${NARROWER}`,
    "write",
    AGENT_PERMISSIONS_INPUT,
  ),
  agentCommand(
    "vault.agent.key",
    "Make a new key",
    "Makes a new key for an agent and answers it, shown this once. Its old key stops working and " +
      "its sessions end. An agent carried over from an approval gets its first key this way. " +
      NARROWER,
    "write",
    AGENT_INPUT,
  ),
  agentCommand(
    "vault.agent.revoke",
    "Revoke an agent",
    "Removes an agent and its key. Its sessions end at once, releasing its locks, and its key is " +
      `refused from then on as revoked. ${NARROWER}`,
    "write",
    AGENT_INPUT,
  ),
];
