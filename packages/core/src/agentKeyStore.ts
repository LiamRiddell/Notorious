/**
 * @module
 * The agents a person added, kept by the core in this device's app state under `agentKeys`
 * (#1558, ADR-0361), never in a vault and never synced. Each agent has an id, a name, the vault
 * it works in, its permissions, and the salt and hash of its key's secret; the key itself is
 * answered once, when it is made, and kept nowhere. The ids of revoked agents are kept too, so a
 * revoked key is told apart from one no agent ever had.
 *
 * The value is versioned: `version` is AGENT_KEYS_VERSION. A value written by a newer version is
 * read as no agents and never written over, so going back to an older build loses nothing.
 * Version 2 (ADR-0413) adds each agent's MCP mode, `tools` or `code`; a version 1 value is read
 * with every agent in `tools`, as it worked before, and is written as version 2 at its next change.
 *
 * ```mermaid
 * flowchart LR
 *   CREATE["create, newKey"] -->|"mintKey"| HASH["salt, hash"]
 *   HASH --> STATE[("app state: agentKeys, version 2")]
 *   RENAME["rename, setPermissions"] --> STATE
 *   REVOKE["revoke"] -->|"id to revoked"| STATE
 *   VERIFY["verify: Bearer key"] --> STATE
 *   STATE --> LIST["list: names and permissions, no key, no hash"]
 * ```
 */
import { claimsBuiltIn } from "@notorious/mcp-gateway";
import {
  AGENT_ID_PATTERN,
  AGENT_PERMISSIONS,
  type AgentKeyRefusal,
  type AgentPermissions,
  type AgentView,
  DEFAULT_MCP_MODE,
  KEPT_MCP_MODE,
  MAX_AGENTS,
  MAX_NAME,
  MCP_MODE,
  type McpMode,
  withoutHiddenCharacters,
} from "@notorious/protocol";
import {
  check,
  checkJson,
  fieldsOf,
  type InferReadonly,
  list,
  nullable,
  number,
  object,
  optional,
  text,
  unknownValue,
} from "@notorious/validation";
import {
  ArgumentError,
  fallbackWhenExpected,
  InvalidOperationError,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { AppState } from "@notorious/vault";
import { type KeptHash, mintKey, newAgentId, readKey, secretMatches } from "./agentKeyHash.ts";

/**
 * The app state setting the agents are kept under.
 */
export const AGENT_KEYS_SETTING = "agentKeys";

/**
 * The version of the value this build writes.
 */
export const AGENT_KEYS_VERSION = 2;

/**
 * The most revoked ids kept; past it the oldest are let go, and their keys read as unknown.
 */
export const MAX_REVOKED = 1_000;

/**
 * The longest value read back; a longer one reads as no agents.
 */
export const MAX_AGENT_KEYS_LENGTH = 512_000;

/**
 * What a refusal says for an agent that is not kept.
 */
export const AGENT_NOT_FOUND = "That agent is not in this vault.";

/**
 * The fields every version keeps of one agent.
 */
const KEPT_AGENT_FIELDS = {
  id: text({ min: 16, max: 16, pattern: AGENT_ID_PATTERN }),
  name: text({ min: 1, max: MAX_NAME }),
  vault: text({ min: 26, max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }),
  permissions: AGENT_PERMISSIONS,
  salt: nullable(text({ min: 32, max: 32, pattern: /^[0-9a-f]{32}$/ })),
  hash: nullable(text({ min: 64, max: 64, pattern: /^[0-9a-f]{64}$/ })),
  createdAt: text({ max: 64 }),
};

/**
 * One agent as version 1 kept it, before agents had an MCP mode.
 */
const KEPT_AGENT_V1 = object(KEPT_AGENT_FIELDS);

/**
 * One agent as it is kept.
 */
const KEPT_AGENT = object({ ...KEPT_AGENT_FIELDS, mcpMode: MCP_MODE });

/**
 * One agent as it is kept, typed from its schema.
 */
export type KeptAgent = InferReadonly<typeof KEPT_AGENT>;

/**
 * An agent's id as it is kept.
 */
const AGENT_ID_TEXT = text({ min: 16, max: 16, pattern: AGENT_ID_PATTERN });

/**
 * The whole value: its version, the agents and the ids of revoked ones.
 */
const AGENT_KEYS = object({
  version: number({ min: 1, max: 1_000_000, whole: true }),
  agents: list(KEPT_AGENT, { max: MAX_AGENTS }),
  revoked: list(AGENT_ID_TEXT, { max: MAX_REVOKED }),
});

/**
 * The whole value, typed from its schema.
 */
export type AgentKeysValue = InferReadonly<typeof AGENT_KEYS>;

/**
 * The value with no agents.
 */
export const NO_AGENT_KEYS: AgentKeysValue = Object.freeze({
  version: AGENT_KEYS_VERSION,
  agents: [],
  revoked: [],
});

/**
 * What is kept, read back: the value, whether a newer build wrote it (then it is never written
 * over), and whether nothing was kept yet.
 */
export interface ReadAgentKeys {
  readonly value: AgentKeysValue;
  readonly newer: boolean;
  readonly empty: boolean;
}

/**
 * The value's outline: its version, and its agents and revoked ids, each read on its own after.
 * Fields a newer build adds are passed over.
 */
const OUTLINE = fieldsOf({
  version: number({ min: 0, max: 1e9, whole: true }),
  agents: optional(list(unknownValue(), { max: MAX_AGENTS })),
  revoked: optional(list(unknownValue(), { max: MAX_REVOKED })),
});

/**
 * The value as kept, read defensively: none for anything that is not the value's outline, none,
 * marked newer, for a value a newer build wrote, and each agent and revoked id read on its own,
 * so one malformed entry drops only itself.
 */
export function readAgentKeys(kept: unknown): ReadAgentKeys {
  const none = (newer: boolean, empty: boolean) => ({ value: NO_AGENT_KEYS, newer, empty });
  if (kept === null || kept === undefined) return none(false, true);
  if (typeof kept !== "string" || kept.length > MAX_AGENT_KEYS_LENGTH) return none(false, false);
  const outline = checkJson(OUTLINE, kept);
  if (!outline.ok) return none(false, false);
  if (outline.value.version > AGENT_KEYS_VERSION) return none(true, false);
  const agents = (outline.value.agents ?? []).flatMap((raw) => {
    const agent = keptAgentOf(raw, outline.value.version);
    return agent === null ? [] : [agent];
  });
  const revoked = (outline.value.revoked ?? []).flatMap((raw) => {
    const read = check(AGENT_ID_TEXT, raw);
    return read.ok ? [read.value] : [];
  });
  return { value: { version: AGENT_KEYS_VERSION, agents, revoked }, newer: false, empty: false };
}

/**
 * One agent read from a value of `version`: a version 1 agent works in `tools`, as it did then.
 * Null for one that does not read, which drops only itself.
 */
function keptAgentOf(raw: unknown, version: number): KeptAgent | null {
  if (version < 2) {
    const old = check(KEPT_AGENT_V1, raw);
    return old.ok ? { ...old.value, mcpMode: KEPT_MCP_MODE } : null;
  }
  const read = check(KEPT_AGENT, raw);
  return read.ok ? read.value : null;
}

/**
 * An agent as it is listed: no salt, no hash, no vault.
 */
export function viewOf(agent: KeptAgent): AgentView {
  return {
    id: agent.id,
    name: agent.name,
    permissions: agent.permissions,
    keyed: agent.hash !== null,
    mcpMode: agent.mcpMode,
    createdAt: agent.createdAt,
  };
}

/**
 * A name as it is compared with the others in its vault: look-alike characters folded to the
 * ones they imitate, lower case, every run of spaces one space.
 */
export function foldedName(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * A name as it is kept: hidden characters taken out, spaces at its ends trimmed, at most
 * MAX_NAME units. Refuses one that is empty after that, one that claims to be the built-in
 * agent's, and one another agent of the vault already has, written alike.
 */
export function cleanAgentName(
  name: string,
  others: readonly KeptAgent[],
): string {
  const clean = withoutHiddenCharacters(name.slice(0, 4 * MAX_NAME), MAX_NAME).trim();
  const refuse = (message: string) => new ArgumentError({ message, context: { argument: "name" } });
  if (clean === "") throw refuse("Give the agent a name.");
  if (claimsBuiltIn(clean)) throw refuse("That name is the built-in agent's. Choose another.");
  if (others.some((other) => foldedName(other.name) === foldedName(clean))) {
    throw refuse("Another agent in this vault has that name. Choose another.");
  }
  return clean;
}

/**
 * What checking a key answers: the agent it belongs to, or why it is refused.
 */
export type KeyCheck =
  | { readonly agent: KeptAgent }
  | { readonly refused: AgentKeyRefusal };

/**
 * The refusal for an agent that is not kept.
 */
function notFound(): NotFoundError {
  return new NotFoundError({ message: AGENT_NOT_FOUND, context: { what: "agent" } });
}

/**
 * An agent carried over from elsewhere, with no key yet: its vault, name, permissions and when
 * it was first allowed.
 */
export interface CarriedAgent {
  readonly vault: string;
  readonly name: string;
  readonly permissions: AgentPermissions;
  readonly at: string;
}

/**
 * What the store carries over the first time it is read with nothing kept yet (ADR-0361): the
 * approvals an earlier version remembered, and the way to clear them once they are carried.
 */
export interface LegacyApprovals {
  read(): Promise<readonly CarriedAgent[]>;
  clear(): Promise<void>;
}

/**
 * What a store is made with besides its app state.
 */
export interface AgentKeyStoreOptions {
  readonly now?: () => Date;
  readonly legacy?: LegacyApprovals;
}

/**
 * The agents the person added, and their keys' hashes.
 */
export class AgentKeyStore {
  readonly #state: Pick<AppState, "getSetting" | "setSetting">;
  readonly #now: () => Date;
  readonly #legacy: LegacyApprovals | undefined;
  #writes: Promise<void> = Promise.resolve();
  /**
   * Settles once what an earlier version remembered is carried over; null until first asked, and
   * again after a carry that failed, so it is tried again.
   */
  #readied: Promise<void> | null = null;

  constructor(
    state: Pick<AppState, "getSetting" | "setSetting">,
    options: AgentKeyStoreOptions = {},
  ) {
    this.#state = state;
    this.#now = options.now ?? (() => new Date());
    this.#legacy = options.legacy;
  }

  /**
   * The value as kept now, once what an earlier version remembered is carried over.
   */
  async read(): Promise<ReadAgentKeys> {
    await this.#ready();
    return await this.#readKept();
  }

  /**
   * The value as kept, read as it is.
   */
  async #readKept(): Promise<ReadAgentKeys> {
    const kept = await this.#state.getSetting(AGENT_KEYS_SETTING)
      .catch((error) => loggedFallback(error, null, "core"));
    return readAgentKeys(kept);
  }

  /**
   * Carries over what an earlier version remembered, once: only while nothing is kept under
   * `agentKeys`, whose first write, even of no agents, ends it for good. A carry that fails is
   * logged and tried again on the next call; the old approvals are cleared only after it is kept.
   */
  #ready(): Promise<void> {
    this.#readied ??= this.#carry().catch((error) => {
      this.#readied = null;
      loggedFallback(error, undefined, "core");
    });
    return this.#readied;
  }

  async #carry(): Promise<void> {
    const legacy = this.#legacy;
    if (legacy === undefined || !(await this.#readKept()).empty) return;
    // One write holds every carried agent, so a quit midway either carried them all or none, and
    // the old approvals go only once it is kept.
    const carried = await legacy.read();
    await this.#write((value) => Promise.resolve(withCarried(value, carried, this.#freshId)));
    await legacy.clear();
  }

  /**
   * The agents of vault `vault`, oldest first.
   */
  async list(vault: string): Promise<KeptAgent[]> {
    return (await this.read()).value.agents.filter((agent) => agent.vault === vault);
  }

  /**
   * The agent `id` of vault `vault`, or a NotFoundError: an agent of another vault is not found.
   */
  async get(id: string, vault: string): Promise<KeptAgent> {
    const agent = (await this.list(vault)).find((kept) => kept.id === id);
    if (agent === undefined) throw notFound();
    return agent;
  }

  /**
   * Adds an agent to vault `vault` and answers it with its key, which is never answered again.
   */
  create(
    vault: string,
    name: string,
    permissions: AgentPermissions,
  ): Promise<{ readonly agent: KeptAgent; readonly key: string }> {
    return this.#change(async (value) => {
      if (value.agents.length >= MAX_AGENTS) {
        throw new LimitExceededError({
          message: `You can add up to ${MAX_AGENTS} agents. Revoke one first.`,
          context: { limit: MAX_AGENTS },
        });
      }
      const others = value.agents.filter((agent) => agent.vault === vault);
      const kept = cleanAgentName(name, others);
      const id = this.#freshId(value);
      const { key, kept: hash } = await mintKey(id);
      const agent: KeptAgent = {
        id,
        name: kept,
        vault,
        permissions,
        ...hash,
        mcpMode: DEFAULT_MCP_MODE,
        createdAt: this.#now().toISOString(),
      };
      return { value: { ...value, agents: [...value.agents, agent] }, answer: { agent, key } };
    });
  }

  /**
   * Adds agents carried over from elsewhere, each with no key yet, and answers how many were
   * added: one whose name another agent of its vault has, or past MAX_AGENTS, is left out.
   */
  carryOver(agents: readonly CarriedAgent[]): Promise<number> {
    return this.#write((value) => Promise.resolve(withCarried(value, agents, this.#freshId)));
  }

  /**
   * Renames agent `id` of vault `vault`, and answers it.
   */
  rename(id: string, vault: string, name: string): Promise<KeptAgent> {
    return this.#update(id, vault, (agent, others) => ({
      ...agent,
      name: cleanAgentName(name, others),
    }));
  }

  /**
   * Replaces the permissions of agent `id` of vault `vault`, and answers it.
   */
  setPermissions(id: string, vault: string, permissions: AgentPermissions): Promise<KeptAgent> {
    return this.#update(id, vault, (agent) => ({ ...agent, permissions }));
  }

  /**
   * Sets how agent `id` of vault `vault` is offered the commands (ADR-0413), and answers it.
   */
  setMcpMode(id: string, vault: string, mcpMode: McpMode): Promise<KeptAgent> {
    return this.#update(id, vault, (agent) => ({ ...agent, mcpMode }));
  }

  /**
   * Makes a new key for agent `id` of vault `vault`, its old one no longer accepted, and answers
   * the agent with the key, which is never answered again.
   */
  newKey(id: string, vault: string): Promise<{ readonly agent: KeptAgent; readonly key: string }> {
    return this.#change(async (value) => {
      const agent = value.agents.find((kept) => kept.id === id && kept.vault === vault);
      if (agent === undefined) throw notFound();
      const { key, kept } = await mintKey(id);
      const next: KeptAgent = { ...agent, ...kept };
      const agents = value.agents.map((each) => each.id === id ? next : each);
      return { value: { ...value, agents }, answer: { agent: next, key } };
    });
  }

  /**
   * Removes agent `id` of vault `vault` and keeps its id as revoked.
   */
  revoke(id: string, vault: string): Promise<void> {
    return this.#change((value) => {
      if (!value.agents.some((kept) => kept.id === id && kept.vault === vault)) throw notFound();
      const agents = value.agents.filter((kept) => kept.id !== id);
      const revoked = [...value.revoked.filter((kept) => kept !== id), id].slice(-MAX_REVOKED);
      return Promise.resolve({ value: { ...value, agents, revoked }, answer: undefined });
    });
  }

  /**
   * Whose key `token` is: the agent, or why it is refused. Every key shaped as one is hashed and
   * compared once, whether or not its agent is known, so the time a refusal takes says nothing.
   */
  async verify(token: string | null): Promise<KeyCheck> {
    if (token === null) return { refused: "missing_key" };
    const parts = readKey(token);
    if (parts === null) return { refused: "malformed_key" };
    const { value } = await this.read();
    const agent = value.agents.find((kept) => kept.id === parts.agent);
    const kept: KeptHash | null = agent !== undefined && agent.salt !== null && agent.hash !== null
      ? { salt: agent.salt, hash: agent.hash }
      : null;
    const matches = await secretMatches(parts.secret, kept);
    if (matches && agent !== undefined) return { agent };
    return { refused: value.revoked.includes(parts.agent) ? "revoked_key" : "unknown_key" };
  }

  /**
   * An id no agent and no revoked agent has.
   */
  readonly #freshId = (value: AgentKeysValue): string => {
    for (;;) {
      const id = newAgentId();
      const taken = value.agents.some((agent) => agent.id === id) || value.revoked.includes(id);
      if (!taken) return id;
    }
  };

  /**
   * Changes one agent of vault `vault` and answers it.
   */
  #update(
    id: string,
    vault: string,
    change: (agent: KeptAgent, others: readonly KeptAgent[]) => KeptAgent,
  ): Promise<KeptAgent> {
    return this.#change((value) => {
      const agent = value.agents.find((kept) => kept.id === id && kept.vault === vault);
      if (agent === undefined) throw notFound();
      const others = value.agents.filter((kept) => kept.vault === vault && kept.id !== id);
      const next = change(agent, others);
      const agents = value.agents.map((each) => each.id === id ? next : each);
      return Promise.resolve({ value: { ...value, agents }, answer: next });
    });
  }

  /**
   * Runs one change at a time, so two windows changing agents at once each keep their change. A
   * value a newer build wrote is never written over.
   */
  async #change<Answer>(
    change: (value: AgentKeysValue) => Promise<{ value: AgentKeysValue; answer: Answer }>,
  ): Promise<Answer> {
    await this.#ready();
    return await this.#write(change);
  }

  /**
   * Runs one change at a time, without waiting for what is carried over: the carry itself writes
   * through here.
   */
  async #write<Answer>(
    change: (value: AgentKeysValue) => Promise<{ value: AgentKeysValue; answer: Answer }>,
  ): Promise<Answer> {
    const run = this.#writes.then(async () => {
      const read = await this.#readKept();
      if (read.newer) {
        throw new InvalidOperationError({
          message:
            "A newer version of Notorious keeps these agents. Update Notorious to change them.",
        });
      }
      const changed = await change(read.value);
      await this.#state.setSetting(AGENT_KEYS_SETTING, JSON.stringify(changed.value));
      return changed.answer;
    });
    // The next change waits for this one to settle; its failure is this caller's.
    this.#writes = Promise.allSettled([run]).then(() => {});
    return await run;
  }
}

/**
 * The value with `agents` carried over, each with no key yet, and how many were added: one whose
 * name another agent of its vault has, or past MAX_AGENTS, is left out.
 */
function withCarried(
  value: AgentKeysValue,
  agents: readonly CarriedAgent[],
  freshId: (value: AgentKeysValue) => string,
): { value: AgentKeysValue; answer: number } {
  const kept: KeptAgent[] = [...value.agents];
  for (const agent of agents) {
    if (kept.length >= MAX_AGENTS) break;
    const others = kept.filter((other) => other.vault === agent.vault);
    const name = ignoreRefusedName(agent.name, others);
    if (name === null) continue;
    kept.push({
      id: freshId({ ...value, agents: kept }),
      name,
      vault: agent.vault,
      permissions: agent.permissions,
      salt: null,
      hash: null,
      mcpMode: KEPT_MCP_MODE,
      createdAt: agent.at,
    });
  }
  return { value: { ...value, agents: kept }, answer: kept.length - value.agents.length };
}

/**
 * A carried-over name as it is kept, or null when it cannot be: an agent of the vault has it, it
 * is empty, or it claims the built-in agent's mark. Only an ArgumentError is expected here.
 */
function ignoreRefusedName(name: string, others: readonly KeptAgent[]): string | null {
  try {
    return cleanAgentName(name, others);
  } catch (error) {
    return fallbackWhenExpected(error, null, ArgumentError);
  }
}
