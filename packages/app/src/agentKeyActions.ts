/**
 * @module
 * What Settings, Agents asks the core (#1558, ADR-0361): the registered agent commands, run
 * through the bridge in the vault on screen, each answer read against its Core API schema. The key
 * a creation or a new key answers is handed to the dialog that shows it once and kept nowhere.
 */
import {
  AGENT_CHANGED,
  AGENT_KEY_MADE,
  AGENT_LIST,
  AGENT_REVOKED,
  type AgentPermissions,
  type AgentView,
  type McpMode,
} from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { Bridge } from "./bridge.ts";

/**
 * An agent with the key just made for it, and the endpoint's address.
 */
export interface KeyMade {
  readonly agent: AgentView;
  readonly key: string;
  readonly url: string;
}

/**
 * What the agents list can do.
 */
export interface AgentKeyActions {
  list(): Promise<readonly AgentView[]>;
  create(name: string, permissions: AgentPermissions): Promise<KeyMade>;
  rename(agent: string, name: string): Promise<AgentView>;
  setPermissions(agent: string, permissions: AgentPermissions): Promise<AgentView>;
  newKey(agent: string): Promise<KeyMade>;
  revoke(agent: string): Promise<void>;
  /**
   * Sets how the agent is offered the commands (ADR-0413); its sessions stay connected.
   */
  setMode(agent: string, mode: McpMode): Promise<AgentView>;
}

/**
 * The agent commands through `bridge`.
 */
export function agentKeyActions(bridge: Pick<Bridge, "command">): AgentKeyActions {
  return {
    list: async () => (await bridge.command("vault.agent.list", {}, AGENT_LIST)).agents,
    create: (name, permissions) =>
      bridge.command("vault.agent.create", { name, permissions }, AGENT_KEY_MADE),
    rename: async (agent, name) =>
      (await bridge.command("vault.agent.rename", { agent, name }, AGENT_CHANGED)).agent,
    setPermissions: async (agent, permissions) =>
      (await bridge.command("vault.agent.permissions", { agent, permissions }, AGENT_CHANGED))
        .agent,
    newKey: (agent) => bridge.command("vault.agent.key", { agent }, AGENT_KEY_MADE),
    revoke: async (agent) => {
      await bridge.command("vault.agent.revoke", { agent }, AGENT_REVOKED);
    },
    setMode: async (agent, mode) =>
      (await bridge.command("app.agent.mcp_mode.set", { agent, mode }, AGENT_CHANGED)).agent,
  };
}

/**
 * The agent actions of a page with no core to ask, as a story or a test draws Settings: no
 * agents, and every change refused by name.
 */
export const NO_AGENT_KEYS: AgentKeyActions = Object.freeze({
  list: () => Promise.resolve([]),
  create: () => Promise.reject(noCore()),
  rename: () => Promise.reject(noCore()),
  setPermissions: () => Promise.reject(noCore()),
  newKey: () => Promise.reject(noCore()),
  revoke: () => Promise.reject(noCore()),
  setMode: () => Promise.reject(noCore()),
});

/**
 * The refusal of a change with no core to make it.
 */
function noCore(): InvalidOperationError {
  return new InvalidOperationError({ message: "There is no core to change agents." });
}
