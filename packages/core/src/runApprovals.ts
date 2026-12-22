/**
 * @module
 * The hold on the built-in agent's writes (agent chat step 10, ADR-0541, docs/features/agent-chat.md
 * sections 3.2, 5.12 and 14.2). While asking is on, a call of the agent that changes something waits
 * for the person before it reaches the gateway: the first held call of a turn makes one request, the
 * page is told with `run.approval`, and the call runs only when the person answers `once` or
 * `chat`. `deny` refuses every call held and tells the agent by name; Stop, the run ending, or a
 * window closing refuses them too and the card reads as expired, so a hold never outlives its run.
 *
 * Only the person can answer: the answer is the app command `app.agent.run.answer`, which is not an
 * MCP tool and is in no agent's tool list, and the run's own `ask` and `chat` come from the page's
 * own command, never from the model. A request id is the core's own random text, kept for the run
 * that made it; an answer for another run, another window, a request already answered or one that
 * never existed is refused by name.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Waiting: a write call is held (asking is on, nothing allowed yet)
 *   Waiting --> Waiting: another write call joins the same request
 *   Waiting --> Allowed: once or chat
 *   Waiting --> Denied: deny
 *   Waiting --> Expired: Stop, the run ends, the window closes
 *   Denied --> Idle: the agent was told, the next write asks again
 *   Allowed --> Allowed: later writes of the turn run at once
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { type APPROVAL_STATUSES, MAX_APPROVAL_STEPS } from "@notorious/protocol/runProgress";

/**
 * Where an approval card is.
 */
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/**
 * What the person can answer a card.
 */
export type ApprovalAnswer = "once" | "chat" | "deny";

/**
 * How a held call ends: it may run, the person did not allow it, or the run ended first.
 */
export type HoldVerdict = "allowed" | "denied" | "stopped";

/**
 * How the run tells the page the state of its card.
 */
export type TellApproval = (
  request: string,
  status: ApprovalStatus,
  steps: readonly string[],
) => void;

/**
 * What a run's approvals need from the core.
 */
export interface RunApprovalOptions {
  /**
   * Whether the run's changing calls wait for the person (ask before edits), when the chat has not
   * allowed them for itself.
   */
  readonly ask: boolean;
  /**
   * Whether the chat was allowed to edit without asking earlier (Allow for this chat).
   */
  readonly chatAllowed: boolean;
  /**
   * Remembers that the person allowed this chat, for its later turns.
   */
  readonly allowChat: () => void;
  readonly tell: TellApproval;
  /**
   * Makes a request id: random text of the core's own.
   */
  readonly newId: () => string;
  /**
   * Whether the page was told of the step `id`: only a step the page knows is listed on the card,
   * so a call id the run never told (empty, too long, past the step limit) is held but not listed,
   * and the card always reads against its schema. Every id is listed when this is left out.
   */
  readonly told?: (id: string) => boolean;
  /**
   * How long a card waits for the person before it expires, in milliseconds (`APPROVAL_WAIT_MS`
   * when left out): a backstop for a card nobody can answer, such as a page that reloaded.
   */
  readonly waitMs?: number;
}

/**
 * How long a card waits by default before it expires: a quarter of an hour. Past it the card reads
 * "Stopped before you answered. Nothing was changed." and the turn ends as stopped.
 */
export const APPROVAL_WAIT_MS = 900_000;

/**
 * A request that waits: the calls held, and how each is let go.
 */
interface Waiting {
  readonly request: string;
  readonly steps: string[];
  readonly settle: Array<(verdict: HoldVerdict) => void>;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The holds of one run.
 */
export class RunApprovals {
  readonly #options: RunApprovalOptions;
  #waiting: Waiting | null = null;
  #allowed: boolean;
  #closed = false;
  /**
   * Every request this run made, so an answer for one already settled is told apart from one that
   * never was, and the same id is never reused.
   */
  readonly #made = new Set<string>();

  constructor(options: RunApprovalOptions) {
    this.#options = options;
    this.#allowed = !options.ask || options.chatAllowed;
  }

  /**
   * Whether a request waits for the person now.
   */
  get waiting(): boolean {
    return this.#waiting !== null;
  }

  /**
   * Holds one call of the agent, named by its call id `step`, until the person answers: `allowed`
   * at once when asking is off or the turn or the chat was allowed, `stopped` at once when the run
   * is over. A call that arrives while a request waits joins it.
   */
  hold(step: string): Promise<HoldVerdict> {
    if (this.#closed) return Promise.resolve("stopped");
    if (this.#allowed) return Promise.resolve("allowed");
    return new Promise<HoldVerdict>((resolve) => {
      const waiting = this.#waiting ?? this.#begin();
      const listed = this.#options.told === undefined || this.#options.told(step);
      if (listed && waiting.steps.length < MAX_APPROVAL_STEPS && !waiting.steps.includes(step)) {
        waiting.steps.push(step);
      }
      waiting.settle.push(resolve);
      this.#told(waiting.request, "waiting", waiting.steps);
    });
  }

  /**
   * Tells the page the card's state. A page that cannot be told (the window went, the bridge threw)
   * is logged and changes nothing here: a call held is still let go by the answer, Stop or the end.
   */
  #told(request: string, status: ApprovalStatus, steps: readonly string[]): void {
    try {
      this.#options.tell(request, status, [...steps]);
    } catch (error) {
      loggedFallback(error, undefined, "core");
    }
  }

  /**
   * The person's answer to `request`. Refused by name when the request is not the one waiting.
   */
  answer(request: string, answer: ApprovalAnswer): void {
    const waiting = this.#waiting;
    if (waiting === null || waiting.request !== request) {
      throw new InvalidOperationError({
        code: "agent.approval-unknown",
        message: this.#made.has(request)
          ? "That approval was answered or has ended"
          : "No approval is waiting under that id",
      });
    }
    this.#waiting = null;
    if (answer === "deny") return this.#end(waiting, "denied", "denied");
    this.#allowed = true;
    if (answer === "chat") this.#options.allowChat();
    this.#end(waiting, answer === "chat" ? "allowedChat" : "allowed", "allowed");
  }

  /**
   * The run is over (it ended, was stopped, or its window closed): a request that waits expires and
   * every call held is refused, and nothing is held afterward.
   */
  close(): void {
    this.#closed = true;
    const waiting = this.#waiting;
    this.#waiting = null;
    if (waiting !== null) this.#end(waiting, "expired", "stopped");
  }

  /**
   * Opens the one request of the run now.
   */
  #begin(): Waiting {
    const request = this.#options.newId();
    this.#made.add(request);
    // A card nobody answers expires: a backstop for a page that went away without a word.
    const timer = setTimeout(
      () => this.#expire(request),
      this.#options.waitMs ?? APPROVAL_WAIT_MS,
    );
    const waiting: Waiting = { request, steps: [], settle: [], timer };
    this.#waiting = waiting;
    return waiting;
  }

  /**
   * The wait is over: the card expires and the calls held are refused, as Stop would.
   */
  #expire(request: string): void {
    const waiting = this.#waiting;
    if (waiting === null || waiting.request !== request) return;
    this.close();
  }

  /**
   * Tells the page how the request ended and lets every call held go with `verdict`.
   */
  #end(waiting: Waiting, status: ApprovalStatus, verdict: HoldVerdict): void {
    clearTimeout(waiting.timer);
    this.#told(waiting.request, status, waiting.steps);
    for (const settle of waiting.settle) settle(verdict);
  }
}
