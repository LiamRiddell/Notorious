/**
 * @module
 * Asking the person when a connected agent wants to reach more (`access_request`, ADR-0039). An
 * agent connects with its key (ADR-0361, agentKeys.ts), which is never asked about; once in, it
 * may ask for more, and its call is held while the page asks "Research agent wants to reach more
 * of My vault": the dialog names what it has, offers only what reaches further, and the answer
 * replaces its scope for that session. A request nobody answers within two minutes is refused and
 * shown as expired; one from an agent of another vault than the one on screen, or past the number
 * of requests that may wait, is refused at once.
 *
 * The approvals an earlier version remembered by an agent's reported name, under
 * `agentGrants.v<vault>` (ADR-0026), are read here once more, for the migration that carries them
 * over to agents with no key yet (agentApprovalMigration.ts).
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Core as Core (approvals)
 *   participant Page
 *   Agent->>Gateway: tools/call access_request (reason)
 *   Gateway->>Core: may it reach more?
 *   Core-->>Page: agent.approvals (waiting, with what it has)
 *   Page->>Core: app.agent.answer (reach)
 *   Core-->>Gateway: its wider scope, or refused
 *   Gateway-->>Agent: its tools changed, or not_allowed
 * ```
 */
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import type { Access, Scope } from "@notorious/mcp-gateway";
import { AGENT_REACHES, type ApprovalRequest, cutToUnits, MAX_NAME } from "@notorious/protocol";
import {
  check,
  checkJson,
  type InferReadonly,
  nullable,
  object,
  oneOf,
  text,
  unknownValue,
} from "@notorious/validation";

/**
 * An agent waiting for the person, or one whose request expired, as the page shows it: the
 * protocol's `APPROVAL_REQUEST`, so what the core keeps is what the Core API describes.
 */
export type { ApprovalRequest };

/**
 * What an agent may reach, as the dialog offers it.
 */
export type Reach = (typeof AGENT_REACHES)[number];

/**
 * Every reach, the narrowest first.
 */
export const REACHES: readonly Reach[] = AGENT_REACHES;

/**
 * The person's answer to a request.
 */
export interface ApprovalAnswer {
  readonly allow: boolean;
  readonly reach: Reach;
  /**
   * For "board": the board's document id.
   */
  readonly board: string | null;
  /**
   * For "project": the project's tree id.
   */
  readonly project: string | null;
  /**
   * Kept by the Core API for an earlier page; nothing is remembered from a wider-scope answer.
   */
  readonly remember: boolean;
}

/**
 * A remembered answer for an agent by name, as it is kept in the app state: the reach, the
 * board or project it names (null for the whole vault or read only), and when it was given.
 */
const AGENT_GRANT = object({
  reach: oneOf(AGENT_REACHES),
  target: nullable(text({ max: 64 })),
  grantedAt: text({ max: 64 }),
});

/**
 * A remembered answer for an agent by name, typed from its schema.
 */
export type AgentGrant = InferReadonly<typeof AGENT_GRANT>;

/**
 * How long a request waits for the person before it is refused.
 */
export const APPROVAL_TIMEOUT_MS = 120_000;

/**
 * How long an expired request stays on show, unless the person closes it first.
 */
export const EXPIRED_SHOWN_MS = 60_000;

/**
 * The most requests that may wait at once; past it, an agent is refused at once.
 */
export const MAX_WAITING = 5;

/**
 * What the approvals need from the core.
 */
export interface ApprovalHost {
  /**
   * The open vault's id, or null when none is open.
   */
  vault(): string | null;
  /**
   * The scope a reach gives in `vault`, bound to that vault, or null when its board or project
   * is gone or `vault` is no longer the vault on screen (#843): an answer is only ever turned
   * into a scope in the vault the person was looking at when they gave it.
   */
  scope(reach: Reach, target: string | null, vault: string): Scope | null;
  /**
   * The requests changed: tell the page.
   */
  changed(requests: readonly ApprovalRequest[]): void;
  newId(): string;
}

/**
 * The key an agent's grant is kept under, which Settings lists as the agent's name and
 * Revoke names again: its name, folded so case and spacing do not matter. The fold is the
 * same on every device whatever its language (a Turkish setting does not fold `I` to a dotless
 * `ı`), and since lowercasing can lengthen a name (`İ` becomes `i` and a combining dot, two
 * units), the folded key is cut again to MAX_NAME units, so the app snapshot can always name it
 * and `app.agent.forget` can always take it back (#842).
 */
export function grantKey(name: string): string {
  const folded = name.trim().replace(/\s+/g, " ").toLowerCase();
  return cutToUnits(folded, MAX_NAME).trimEnd();
}

/**
 * A grant key as it is read back from the app state: at most MAX_NAME units with no broken
 * character, as the app snapshot's `REMEMBERED_AGENT` names it. A key written before #842,
 * longer than that, is dropped, since it could never be shown or revoked.
 */
const GRANT_KEY = text({ max: MAX_NAME });

/**
 * The target an answer names for its reach, or undefined when the answer does not fit.
 */
export function answerTarget(answer: ApprovalAnswer): string | null | undefined {
  if (!REACHES.includes(answer.reach)) return undefined;
  if (answer.reach === "board") return answer.board ?? undefined;
  if (answer.reach === "project") return answer.project ?? undefined;
  return null;
}

/**
 * What a scope reaches, as the dialog names it: read only, every board, one board, or the
 * boards of a project.
 */
export function reachOf(scope: Scope): Reach {
  if (scope.readOnly) return "read";
  if (scope.boards === "all") return "vault";
  return scope.boards.length === 1 ? "board" : "project";
}

/**
 * The reaches that give an agent more than `has`: from reading, any writing; from one board,
 * a project or the vault; from a project, the vault; from the vault, nothing.
 */
export function widerReaches(has: Reach): Reach[] {
  if (has === "read") return ["board", "project", "vault"];
  const order: Reach[] = ["board", "project", "vault"];
  return order.slice(order.indexOf(has) + 1);
}

/**
 * A request in flight, with the way to settle it.
 */
interface Pending {
  readonly request: ApprovalRequest;
  readonly vault: string;
  readonly settle: (access: Access | null) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The agents waiting for the person, and their answers.
 */
export class AgentApprovals {
  readonly #host: ApprovalHost;
  readonly #timeoutMs: number;
  readonly #waiting = new Map<string, Pending>();
  readonly #expired = new Map<
    string,
    { request: ApprovalRequest; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(host: ApprovalHost, timeoutMs: number = APPROVAL_TIMEOUT_MS) {
    this.#host = host;
    this.#timeoutMs = timeoutMs;
  }

  /**
   * The requests on show, oldest first.
   */
  list(): ApprovalRequest[] {
    return [
      ...[...this.#waiting.values()].map((pending) => pending.request),
      ...[...this.#expired.values()].map((expired) => expired.request),
    ];
  }

  /**
   * An agent already connected asks for more than `scope`: the person's answer, or null when
   * refused, when it already reaches everything, when no vault is open, or when the agent
   * works in another vault than the one on screen (the person is only ever asked about the
   * vault they are looking at).
   */
  async widen(agent: { name: string; scope: Scope }, reason: string | null): Promise<Scope | null> {
    const vault = this.#host.vault();
    const has = reachOf(agent.scope);
    if (vault === null || widerReaches(has).length === 0) return null;
    if (agent.scope.vault !== undefined && agent.scope.vault !== vault) return null;
    if (this.#waiting.size >= MAX_WAITING) return null;
    const access = await this.#ask({ name: agent.name }, vault, { has, reason });
    return access?.scope ?? null;
  }

  /**
   * Holds the agent until the person answers or the request expires.
   */
  #ask(
    client: { readonly name: string },
    vault: string,
    wider: NonNullable<ApprovalRequest["wider"]>,
  ): Promise<Access | null> {
    const request: ApprovalRequest = {
      id: this.#host.newId(),
      name: client.name,
      status: "waiting",
      wider,
    };
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.#expire(request.id), this.#timeoutMs);
      this.#waiting.set(request.id, { request, vault, settle: resolve, timer });
      this.#host.changed(this.list());
    });
  }

  /**
   * Refuses a request nobody answered, and keeps it on show as expired for a while.
   */
  #expire(id: string): void {
    const pending = this.#waiting.get(id);
    if (pending === undefined) return;
    this.#waiting.delete(id);
    pending.settle(null);
    const request = { ...pending.request, status: "expired" as const };
    const timer = setTimeout(() => this.#dismiss(id), EXPIRED_SHOWN_MS);
    this.#expired.set(id, { request, timer });
    this.#host.changed(this.list());
  }

  #dismiss(id: string): void {
    const expired = this.#expired.get(id);
    if (expired === undefined) return;
    clearTimeout(expired.timer);
    this.#expired.delete(id);
    this.#host.changed(this.list());
  }

  /**
   * The person's answer. Closing an expired request dismisses it. Throws when the request is
   * unknown or the answer names a board or project that is not there. An answer to a request
   * whose vault is no longer on screen refuses the agent and throws, since the person cannot
   * have meant a scope in a vault they are not looking at (#843).
   */
  answer(id: string, answer: ApprovalAnswer): Promise<void> {
    // A refusal of the answer rejects the promise rather than throwing where it is called.
    return Promise.resolve().then(() => this.#answerNow(id, answer));
  }

  /**
   * The answer, settled at once.
   */
  #answerNow(id: string, answer: ApprovalAnswer): void {
    if (this.#expired.has(id)) return this.#dismiss(id);
    const pending = this.#waiting.get(id);
    if (pending === undefined) {
      throw new NotFoundError({
        message: "This request is no longer waiting",
        context: { what: "request" },
      });
    }
    if (!answer.allow) return this.#settle(pending, null);
    const target = answerTarget(answer);
    if (target === undefined) {
      throw new ArgumentError({
        message: "Choose what the agent can reach",
        context: { argument: "target" },
      });
    }
    // Asked for more, the answer must reach further than what the agent has.
    const wider = pending.request.wider;
    if (wider !== undefined && !widerReaches(wider.has).includes(answer.reach)) {
      throw new ArgumentError({
        message: "Choose more than the agent can reach now",
        context: { argument: "reach" },
      });
    }
    // The scope is bound to the vault the agent asked about, never to whichever is on screen.
    if (this.#host.vault() !== pending.vault) {
      this.#settle(pending, null);
      throw new InvalidOperationError({
        code: "core.vault-closed",
        message: "The vault this agent asked about is no longer open",
      });
    }
    const scope = this.#host.scope(answer.reach, target, pending.vault);
    if (scope === null) {
      throw new NotFoundError({
        message: "That board or project is no longer in the vault",
        context: { what: "scope" },
      });
    }
    this.#settle(pending, { name: pending.request.name, scope });
  }

  #settle(pending: Pending, access: Access | null): void {
    clearTimeout(pending.timer);
    this.#waiting.delete(pending.request.id);
    pending.settle(access);
    this.#host.changed(this.list());
  }

  /**
   * Refuses everyone waiting, as the app closes or the vault changes.
   */
  refuseAll(): void {
    for (const pending of [...this.#waiting.values()]) this.#settle(pending, null);
    for (const id of [...this.#expired.keys()]) this.#dismiss(id);
  }
}

/**
 * The remembered grants, read defensively: anything malformed is dropped, and so is a grant
 * kept under a key longer than MAX_NAME units or holding a broken character (#842).
 */
export function readGrants(value: unknown): Record<string, AgentGrant> {
  if (typeof value !== "string" || value.length > 60_000) return {};
  // Text that is not JSON holds no grants.
  const read = checkJson(unknownValue(), value);
  if (!read.ok) return {};
  const parsed = read.value;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const grants: Record<string, AgentGrant> = Object.create(null);
  for (const [key, raw] of Object.entries(parsed)) {
    // Each grant is read on its own, so one malformed entry, or one kept under a name too long
    // to show, drops only itself.
    const grant = check(AGENT_GRANT, raw);
    if (grant.ok && check(GRANT_KEY, key).ok) grants[key] = grant.value;
  }
  return grants;
}

/**
 * The app state key an earlier version kept a vault's remembered agents under, which the
 * carry-over reads (a setting key: letters and digits).
 */
export function grantsKey(vault: string): string {
  return `agentGrants.v${vault.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}
