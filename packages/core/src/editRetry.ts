/**
 * @module
 * Beginning an edit again after the person's own earlier connection (#143, ADR-0187). When the
 * page opens a board anew (the board was closed and opened, or its view was let go), the person's
 * new connection is a different writer from the old one, and the old connection's editing lock
 * runs out only 5 seconds after it closed. A begin in that window is refused as `locked`, naming
 * the person themselves. It is not someone else editing, so the core asks again until the old lock
 * has lapsed, instead of telling the editor to give up its text.
 *
 * ```mermaid
 * flowchart LR
 *   BEGIN["begin"] -->|"done"| DONE["answer done"]
 *   BEGIN -->|"locked, only by the person's own earlier sessions"| WAIT["wait 500 ms"]
 *   WAIT -->|"within 6 s"| BEGIN
 *   WAIT -->|"past 6 s"| REFUSED["answer the refusal"]
 *   BEGIN -->|"any other refusal"| REFUSED
 * ```
 *
 * Only a lock held by a person's own earlier session is waited out: another person's lock, an
 * agent's, and every other refusal are answered at once.
 */
import { EDITING_LEASE_MS, type ServerMessage } from "@notorious/protocol";

/**
 * How long to wait between begins while the person's own earlier lock runs out, in milliseconds.
 */
export const EDIT_RETRY_MS = 500;

/**
 * The longest a begin keeps asking: the lease, and a second for the housekeeping that ends it.
 */
export const EDIT_RETRY_BUDGET_MS = EDITING_LEASE_MS + 1_000;

/**
 * Whether `reply` refuses a begin only because of locks the person's own earlier sessions hold:
 * `locked`, with at least one lock named, each held by a person's session other than `current`
 * that `isOwn` says is theirs.
 */
export function blockedByOwnEarlierSession(
  reply: ServerMessage,
  current: string | undefined,
  isOwn: (session: string) => boolean,
): boolean {
  if (reply.type !== "refused" || reply.code !== "locked" || reply.locks.length === 0) return false;
  return reply.locks.every((lock) =>
    lock.holder.kind === "person" && lock.holder.session !== current && isOwn(lock.holder.session)
  );
}

/**
 * What a retry needs from the world: asking, who the person's sessions are, and time.
 */
export interface RetryParts {
  /**
   * Sends one begin and answers the board's reply.
   */
  attempt(): Promise<ServerMessage>;
  /**
   * The person's current session on the board, if known.
   */
  current(): string | undefined;
  /**
   * Whether a session is one the person has had.
   */
  isOwn(session: string): boolean;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/**
 * Begins, asking again every `EDIT_RETRY_MS` while only the person's own earlier sessions stand
 * in the way, for at most `EDIT_RETRY_BUDGET_MS`; answers the last reply.
 */
export async function beginThroughOwnLapse(parts: RetryParts): Promise<ServerMessage> {
  const started = parts.now();
  let reply = await parts.attempt();
  while (
    blockedByOwnEarlierSession(reply, parts.current(), parts.isOwn) &&
    parts.now() - started < EDIT_RETRY_BUDGET_MS
  ) {
    await parts.sleep(EDIT_RETRY_MS);
    reply = await parts.attempt();
  }
  return reply;
}
