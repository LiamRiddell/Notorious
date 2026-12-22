/**
 * @module
 * Agents a person adds by name, with permissions and an API key (#1558, ADR-0361). The person
 * creates an agent in Settings, Agents, or an agent with its own key creates one through
 * `vault.agent.create`; the answer carries the key once, and the agent's MCP client sends it as
 * `Authorization: Bearer <key>` on every request. The core keeps a salted hash of the key's secret,
 * never the key, and nothing it sends back after that first answer holds it.
 *
 * A key is `notorious_`, the agent's id (16 hex digits) and `_`, then the secret (64 hex digits,
 * 32 random bytes). The id lets the core find the agent without trying every hash; the secret is
 * what is checked.
 *
 * ```mermaid
 * flowchart LR
 *   CREATE["vault.agent.create: name, permissions"] --> CORE["Core: mint the key"]
 *   CORE -->|"salt, SHA-256 of the secret"| STATE[("App state: agentKeys")]
 *   CORE -->|"the key, once"| PERSON["Settings: copy, MCP config"]
 *   PERSON --> CLIENT["MCP client: Authorization: Bearer"]
 *   CLIENT --> GATEWAY["Gateway: the agent and its scope from the key"]
 * ```
 */
import { BOARD_ID_PATTERN, MAX_NAME } from "./collaboration.ts";
import type { InferReadonly } from "@notorious/validation";
import { boolean, list, object, oneOf, optional, text } from "./schema.ts";

/**
 * What every agent key starts with, so a key pasted somewhere it should not be is easy to find.
 */
export const AGENT_KEY_PREFIX = "notorious_";

/**
 * An agent's id: 16 lower-case hex digits, the part of its key that names it.
 */
export const AGENT_ID_PATTERN = /^[0-9a-f]{16}$/;

/**
 * A whole agent key: the prefix, the agent's id, `_` and the 64 hex digits of its secret.
 */
export const AGENT_KEY_PATTERN = /^notorious_[0-9a-f]{16}_[0-9a-f]{64}$/;

/**
 * How long every agent key is, in characters.
 */
export const AGENT_KEY_LENGTH = AGENT_KEY_PREFIX.length + 16 + 1 + 64;

/**
 * The most agents kept on one device, across every vault.
 */
export const MAX_AGENTS = 100;

/**
 * The most boards one agent's permissions may name.
 */
export const MAX_AGENT_BOARDS = 100;

/**
 * The most command groups one agent's permissions may name.
 */
export const MAX_AGENT_GROUPS = 64;

/**
 * How far an agent reaches in its vault: every board, the boards of one project as they are when
 * it connects, or the boards named.
 */
export const AGENT_REACH_KINDS = ["vault", "project", "boards"] as const;

/**
 * How far an agent reaches, one of AGENT_REACH_KINDS.
 */
export type AgentReachKind = (typeof AGENT_REACH_KINDS)[number];

/**
 * How an agent's MCP client is offered the commands (ADR-0413): `tools`, one tool per command, or
 * `code`, four tools that run one TypeScript script against a typed API of the same commands.
 * There is no mix of the two.
 */
export const MCP_MODES = ["tools", "code"] as const;

/**
 * How an agent is offered the commands, one of MCP_MODES.
 */
export type McpMode = (typeof MCP_MODES)[number];

/**
 * The mode a new agent starts in: Code Mode, one script a task, as one change (ADR-0490 addendum,
 * the owner's decision of 20 November 2026). The person can change it in Settings, Agents, for each
 * agent, and Code Mode is turned off for an agent by choosing one tool per command.
 */
export const DEFAULT_MCP_MODE: McpMode = "code";

/**
 * The mode an agent that already existed works in, and a session given no mode: one tool per
 * command, as it was when the agent was added. Changing the default for new agents never changes
 * what a connected agent is offered.
 */
export const KEPT_MCP_MODE: McpMode = "tools";

/**
 * An agent's MCP mode, as a command takes it.
 */
export const MCP_MODE = oneOf(
  MCP_MODES,
  "How the agent is offered the commands: `tools`, one tool per command, or `code`, scripts",
);

/**
 * A command group's name: the plugin that owns the commands, or `core` for the ones no optional
 * plugin owns (ADR-0357). `@notorious/commands` checks the name against the plugins.
 */
export const AGENT_GROUP_PATTERN = /^[a-z][a-zA-Z]{0,31}$/;

/**
 * An agent's id, as a command takes it.
 */
export const AGENT_ID = text({
  min: 16,
  max: 16,
  pattern: AGENT_ID_PATTERN,
  description: "The agent's id, as vault.agent.list gives it",
});

/**
 * An agent's name: what the person calls it, shown beside its cursor and its changes. The core
 * takes hidden characters out and refuses a name that is empty after that.
 */
export const AGENT_NAME = text({
  min: 1,
  max: MAX_NAME,
  description: "The agent's name, 1 to 80 characters, shown beside its changes",
});

/**
 * A project of the vault, by its tree id, for an agent that reaches one project.
 */
const AGENT_PROJECT = text({
  max: 32,
  pattern: /^\d{1,10}@\d{1,20}$/,
  description: "For reach `project`: the project's id in the vault's tree",
});

/**
 * A board, by its document id, for an agent that reaches the boards named.
 */
const AGENT_BOARD = text({
  max: 26,
  pattern: BOARD_ID_PATTERN,
  description: "A board's document id",
});

/**
 * A command group's name.
 */
const AGENT_GROUP = text({
  max: 32,
  pattern: AGENT_GROUP_PATTERN,
  description: "A command group: `core`, `agents`, or an optional plugin's id such as `comments`",
});

/**
 * What an agent may do: how far it reaches (with the project or the boards that reach names),
 * whether it may change what it reaches, and which command groups it may use. Without `groups` it
 * may use every group, the ones a plugin turned on later included.
 */
export const AGENT_PERMISSIONS = object({
  reach: oneOf(AGENT_REACH_KINDS, "How far the agent reaches: `vault`, `project` or `boards`"),
  project: optional(AGENT_PROJECT),
  boards: optional(
    list(AGENT_BOARD, {
      min: 1,
      max: MAX_AGENT_BOARDS,
      description: "For reach `boards`: the boards the agent may use",
    }),
  ),
  write: boolean("Whether the agent may change what it reaches; false lets it only read"),
  groups: optional(
    list(AGENT_GROUP, {
      max: MAX_AGENT_GROUPS,
      description: "The command groups the agent may use; every group when left out",
    }),
  ),
});

/**
 * What an agent may do, typed from AGENT_PERMISSIONS.
 */
export type AgentPermissions = InferReadonly<typeof AGENT_PERMISSIONS>;

/**
 * An agent as it is listed: never its key, only whether it has one. An agent carried over from a
 * remembered approval has none until the person makes one (ADR-0361).
 */
export const AGENT_VIEW = object({
  id: AGENT_ID,
  name: AGENT_NAME,
  permissions: AGENT_PERMISSIONS,
  keyed: boolean("Whether the agent has a key; one carried over from an approval has none yet"),
  mcpMode: MCP_MODE,
  createdAt: text({ max: 64, description: "When the agent was added, as an ISO time" }),
});

/**
 * An agent as it is listed, typed from AGENT_VIEW.
 */
export type AgentView = InferReadonly<typeof AGENT_VIEW>;

/**
 * What `vault.agent.list` answers.
 */
export const AGENT_LIST = object({
  agents: list(AGENT_VIEW, { max: MAX_AGENTS }),
});

/**
 * What `vault.agent.create` and `vault.agent.key` answer: the agent, its key, which is never sent
 * again, and the address of the MCP endpoint the key is for.
 */
export const AGENT_KEY_MADE = object({
  agent: AGENT_VIEW,
  key: text({ min: AGENT_KEY_LENGTH, max: AGENT_KEY_LENGTH, pattern: AGENT_KEY_PATTERN }),
  url: text({ max: 200 }),
});

/**
 * What `vault.agent.rename` and `vault.agent.permissions` answer: the agent as it is now.
 */
export const AGENT_CHANGED = object({ agent: AGENT_VIEW });

/**
 * What `vault.agent.revoke` answers: the id of the agent revoked.
 */
export const AGENT_REVOKED = object({ revoked: AGENT_ID });

/**
 * Why a connection's key is refused: none was sent, it is not shaped as a key, no agent has it,
 * its agent was revoked, or the vault its agent works in is not on this computer.
 */
export const AGENT_KEY_REFUSALS = [
  "missing_key",
  "malformed_key",
  "unknown_key",
  "revoked_key",
  "vault_unavailable",
] as const;

/**
 * Why a connection's key is refused, one of AGENT_KEY_REFUSALS.
 */
export type AgentKeyRefusal = (typeof AGENT_KEY_REFUSALS)[number];

/**
 * What each refusal tells the client, in plain words that hold nothing of the key.
 */
export const AGENT_KEY_REFUSAL_MESSAGES: Readonly<Record<AgentKeyRefusal, string>> = Object.freeze({
  missing_key: "Send this agent's key as Authorization: Bearer. Add the agent in Notorious, " +
    "Settings, Agents to get one.",
  malformed_key: "That is not a Notorious agent key. Copy the key again from where you saved it.",
  unknown_key: "No agent has that key. Add the agent in Notorious, Settings, Agents.",
  revoked_key: "This agent was revoked in Notorious. Ask the person to add it again.",
  vault_unavailable: "The vault this agent works in is not on this computer, or could not be " +
    "opened. Open it in Notorious and connect again.",
});
