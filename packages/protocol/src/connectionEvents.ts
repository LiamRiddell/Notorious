/**
 * @module
 * The connection events of a board (#531, ADR-0201): what happened to its connectors, told to
 * anyone who follows the `connections/<board>` topic (the page) or the board's `connections`
 * resource (an agent). A connector is `added`, `reconnected` (an end moved or the ends swapped),
 * `removed`, `restyled` (its line changed) or `relabelled` (its labels changed), or a change to
 * one was `refused` with a reason: `self`, `repeat` or `loop` (the rules `board.connector.check`
 * answers), `locked` (a lock is in the way) or `missing` (a block or connector is not there).
 *
 * An event carries a kind, a connector id and, for a refusal, a reason code, and nothing else:
 * no text of the board and no message of the refusal. The board worker works the events out from
 * the edits it commits and refuses, so every writer's change is told once, an undo included, and
 * a person's drag, which is a gesture of the page, arrives as the `board.connector.add` or
 * `board.connector.reconnect` it ends as.
 *
 * ```mermaid
 * flowchart LR
 *   EDITS["committed edits<br/>and their undo"] --> OF["connectionEventsOf"]
 *   REFUSED["a refused run<br/>or change"] --> REFUSAL["refusedFromCalls,<br/>refusedFromOperations"]
 *   OF & REFUSAL --> BATCH["batchOf: at most 100,<br/>the rest counted"]
 *   BATCH --> WORKER["board worker to core"]
 *   WORKER --> THROTTLE["ConnectionThrottle,<br/>one for each subscriber"]
 * ```
 */
import { ITEM_ID_PATTERN } from "./collaboration.ts";
import type { BoardOperation, CommandCall } from "./collaboration.ts";
import { BOARD_ID_PATTERN } from "./collaboration.ts";
import { list, nullable, number, object, oneOf, optional, text } from "./schema.ts";
import type { Infer } from "./schema.ts";

/**
 * What can happen to a connector, in the order the docs list them.
 */
export const CONNECTION_EVENT_KINDS = [
  "added",
  "reconnected",
  "removed",
  "restyled",
  "relabelled",
  "refused",
] as const;

/**
 * One thing that can happen to a connector.
 */
export type ConnectionEventKind = (typeof CONNECTION_EVENT_KINDS)[number];

/**
 * Why a change to a connector was refused: the three rules `board.connector.check` answers, a
 * lock in the way, or a block or connector the board does not hold.
 */
export const CONNECTION_REFUSAL_REASONS = ["self", "repeat", "loop", "locked", "missing"] as const;

/**
 * One reason a change to a connector was refused.
 */
export type ConnectionRefusalReason = (typeof CONNECTION_REFUSAL_REASONS)[number];

/**
 * The most events one batch carries; the rest of a larger change are counted in `omitted`.
 */
export const MAX_CONNECTION_EVENTS = 100;

/**
 * The most events the core keeps for a board, for an agent that reads them (the resource).
 */
export const KEPT_CONNECTION_EVENTS = 200;

/**
 * One connector event: the kind, the connector (null for a refusal that names none, such as a
 * removal of several), and for a refusal its reason.
 */
export const CONNECTION_EVENT = object({
  kind: oneOf(CONNECTION_EVENT_KINDS),
  connector: nullable(text({ max: 64, pattern: ITEM_ID_PATTERN })),
  reason: optional(oneOf(CONNECTION_REFUSAL_REASONS)),
});

/**
 * One connector event.
 */
export type ConnectionEvent = Infer<typeof CONNECTION_EVENT>;

const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A batch of connector events: the board, the board's change number when they happened, at most
 * MAX_CONNECTION_EVENTS of them in order, and how many more the batch held (`omitted`), so a
 * change to 10,000 connectors is one bounded message.
 */
export const CONNECTIONS_BATCH = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  seq: COUNT,
  events: list(CONNECTION_EVENT, { max: MAX_CONNECTION_EVENTS }),
  omitted: COUNT,
});

/**
 * A batch of connector events.
 */
export type ConnectionsBatch = Infer<typeof CONNECTIONS_BATCH>;

/**
 * The first event of a `connections/<board>` subscription: the board and its change number now.
 * Events follow from the next change on.
 */
export const CONNECTIONS_SNAPSHOT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  seq: COUNT,
});

/**
 * Whether `value` is a connector id the board accepts.
 */
function isId(value: unknown): value is string {
  return typeof value === "string" && ITEM_ID_PATTERN.test(value);
}

/**
 * The event an edit of a connector is, or null for an edit of anything else.
 */
function kindOf(operation: BoardOperation): ConnectionEventKind | null {
  switch (operation.action) {
    case "connect":
      return "added";
    case "disconnect":
      return "removed";
    case "reconnect":
    case "reverse":
      return "reconnected";
    case "line":
      return "restyled";
    case "label":
      return "relabelled";
    default:
      return null;
  }
}

/**
 * The events a committed change made, in order, each kind once for each connector. `operations`
 * are the edits applied and `inverse` the edits that undo them: a connector the change took away
 * with a block it removed appears only in the inverse (as a `connect` to put it back), and is
 * told as removed. An undo is a change like any other, so it tells its own edits once.
 */
export function connectionEventsOf(
  operations: readonly BoardOperation[],
  inverse: readonly BoardOperation[],
): ConnectionEvent[] {
  const events: ConnectionEvent[] = [];
  // Each kind of event once for each connector, by a key the id's pattern cannot forge.
  const told = new Set<string>();
  const named = new Set<string>();
  const tell = (kind: ConnectionEventKind, id: unknown): void => {
    if (!isId(id)) return;
    const key = `${kind}:${id}`;
    if (told.has(key)) return;
    told.add(key);
    events.push({ kind, connector: id });
  };
  for (const operation of operations) {
    const kind = kindOf(operation);
    if (kind === null || !("id" in operation)) continue;
    named.add(operation.id);
    tell(kind, operation.id);
  }
  for (const operation of inverse) {
    if (operation.action === "connect" && !named.has(operation.id)) tell("removed", operation.id);
  }
  return events;
}

/**
 * Cuts events to a batch: the first MAX_CONNECTION_EVENTS, the rest counted.
 */
export function batchOf(
  board: string,
  seq: number,
  events: readonly ConnectionEvent[],
  omitted: number = 0,
): ConnectionsBatch {
  return {
    board,
    seq,
    events: events.slice(0, MAX_CONNECTION_EVENTS),
    omitted: omitted + Math.max(0, events.length - MAX_CONNECTION_EVENTS),
  };
}

/**
 * The commands that change a connector: their input names it in `id`, or in `ids` for those that
 * take many.
 */
const CONNECTOR_COMMANDS: ReadonlySet<string> = new Set([
  "board.connector.add",
  "board.connector.reconnect",
  "board.connector.style",
  "board.connector.label",
  "board.connector.reverse",
  "board.connector.remove",
  "board.connectors.remove",
]);

/**
 * The prefix a command's refusal carries, naming which command of the run it was.
 */
const COMMAND_PREFIX = /^command (\d{1,6}): /;

/**
 * The prefix of a refusal by a rule `refuse` named (ADR-0136).
 */
const RULE_PREFIX = /^refused by (self|repeat|loop): /;

/**
 * The event a refused run is, or null when it is no refusal of a connector: the refusal names
 * the command of the run (`command 2: ...`), that command changes a connector, and the refusal
 * is a broken rule, a missing block or connector, or a lock. Only the connector's id and the
 * reason are kept, never the message.
 */
export function refusedFromCalls(
  calls: readonly CommandCall[],
  code: string,
  message: string,
): ConnectionEvent | null {
  const prefix = COMMAND_PREFIX.exec(message);
  if (prefix === null) return null;
  const call = calls[Number(prefix[1]) - 1];
  if (call === undefined || !CONNECTOR_COMMANDS.has(call.command)) return null;
  const rule = code === "invalid" ? RULE_PREFIX.exec(message.slice(prefix[0].length)) : null;
  const reason = rule === null ? reasonOfCode(code) : reasonOfCode(rule[1] ?? "");
  if (reason === null) return null;
  return { kind: "refused", connector: idOfInput(call.input), reason };
}

/**
 * The event a change refused while it was applied is: a lock or a missing item, on the first
 * connector the edits name; null when the edits name none or the refusal is another.
 */
export function refusedFromOperations(
  operations: readonly BoardOperation[],
  code: string,
): ConnectionEvent | null {
  const reason = code === "locked" || code === "missing" ? code : null;
  if (reason === null) return null;
  for (const operation of operations) {
    if (kindOf(operation) !== null && "id" in operation && isId(operation.id)) {
      return { kind: "refused", connector: operation.id, reason };
    }
  }
  return null;
}

/**
 * The reason a refusal code or rule word stands for, or null.
 */
function reasonOfCode(word: string): ConnectionRefusalReason | null {
  const found = CONNECTION_REFUSAL_REASONS.find((reason) => reason === word);
  return found ?? null;
}

/**
 * The connector a command's input names: its `id`, or the only one of its `ids`; null when it
 * names none or several. The input is a call of an agent or a page: it is read as own fields,
 * and only an id of the right form is kept.
 */
function idOfInput(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  if (Object.hasOwn(input, "id")) {
    const id: unknown = Reflect.get(input, "id");
    return isId(id) ? id : null;
  }
  if (!Object.hasOwn(input, "ids")) return null;
  const ids: unknown = Reflect.get(input, "ids");
  if (!Array.isArray(ids) || ids.length !== 1) return null;
  const [only]: unknown[] = ids;
  return isId(only) ? only : null;
}

/**
 * What a throttle lets through for one subscriber.
 */
export interface ThrottleOptions {
  /**
   * The most batches delivered at once after a quiet spell.
   */
  readonly burst: number;
  /**
   * How many batches a second are delivered once the burst is spent.
   */
  readonly perSecond: number;
}

/**
 * The limit on every subscriber: ten batches at once, then ten a second.
 */
export const DEFAULT_THROTTLE: ThrottleOptions = Object.freeze({ burst: 10, perSecond: 10 });

/**
 * A subscriber's share of connection events (a token bucket). A batch that fits is delivered; one
 * that does not is held and merged with those after it, as far as MAX_CONNECTION_EVENTS allows
 * and the rest counted in `omitted`, so a subscriber that cannot keep up is given fewer, larger
 * batches and never a growing queue. The owner asks `waitMs` when to call `release`.
 */
export class ConnectionThrottle {
  readonly #burst: number;
  readonly #perSecond: number;
  #tokens: number;
  #at: number | null = null;
  #held: ConnectionsBatch | null = null;

  constructor(options: ThrottleOptions = DEFAULT_THROTTLE) {
    this.#burst = Number.isFinite(options.burst) && options.burst >= 1
      ? Math.floor(options.burst)
      : DEFAULT_THROTTLE.burst;
    this.#perSecond = Number.isFinite(options.perSecond) && options.perSecond > 0
      ? options.perSecond
      : DEFAULT_THROTTLE.perSecond;
    this.#tokens = this.#burst;
  }

  /**
   * Refills the bucket for the time since it was last read. A clock that went backwards refills
   * nothing.
   */
  #refill(now: number): void {
    if (this.#at !== null && Number.isFinite(now) && now > this.#at) {
      this.#tokens = Math.min(
        this.#burst,
        this.#tokens + (now - this.#at) * this.#perSecond / 1_000,
      );
    }
    if (Number.isFinite(now)) this.#at = now;
  }

  /**
   * Offers a batch at time `now` (ms): answers the batch to deliver now (this one, merged with
   * any held), or null when it was held.
   */
  offer(batch: ConnectionsBatch, now: number): ConnectionsBatch | null {
    this.#held = this.#held === null ? batch : merged(this.#held, batch);
    return this.release(now);
  }

  /**
   * Delivers the held batch if the bucket has a token, or answers null.
   */
  release(now: number): ConnectionsBatch | null {
    this.#refill(now);
    if (this.#held === null || this.#tokens < 1) return null;
    this.#tokens -= 1;
    const out = this.#held;
    this.#held = null;
    return out;
  }

  /**
   * How long until a held batch can be delivered, or null with nothing held.
   */
  waitMs(now: number): number | null {
    if (this.#held === null) return null;
    this.#refill(now);
    if (this.#tokens >= 1) return 0;
    return Math.ceil((1 - this.#tokens) * 1_000 / this.#perSecond);
  }

  /**
   * Whether a batch is held back.
   */
  get holding(): boolean {
    return this.#held !== null;
  }
}

/**
 * Two batches of one board as one: the later change number, the events in order up to the limit,
 * and everything else counted.
 */
function merged(first: ConnectionsBatch, second: ConnectionsBatch): ConnectionsBatch {
  const events = [...first.events, ...second.events];
  return {
    board: second.board,
    seq: Math.max(first.seq, second.seq),
    events: events.slice(0, MAX_CONNECTION_EVENTS),
    omitted: first.omitted + second.omitted + Math.max(0, events.length - MAX_CONNECTION_EVENTS),
  };
}
