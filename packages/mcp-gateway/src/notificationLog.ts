/**
 * @module
 * The notifications a session was sent, numbered, so an agent whose event stream dropped can
 * open it again with the last number it saw (`Last-Event-ID`) and be sent what it missed
 * (#269, docs/architecture/mcp.md). The log keeps the last 1,000; an agent that missed more,
 * or names a number the log never gave, is told every resource it follows changed instead, so
 * it reads them again and misses nothing.
 */

/**
 * How many notifications each session keeps for an agent that reconnects.
 */
export const KEPT_NOTIFICATIONS = 1_000;

/**
 * One notification as it was sent: its number and the message.
 */
export interface LoggedNotification {
  readonly id: number;
  readonly message: Readonly<Record<string, unknown>>;
}

/**
 * A session's last KEPT_NOTIFICATIONS notifications, numbered from 1.
 */
export class NotificationLog {
  readonly #limit: number;
  readonly #entries: LoggedNotification[] = [];
  #last = 0;

  constructor(limit: number = KEPT_NOTIFICATIONS) {
    this.#limit = Number.isSafeInteger(limit) && limit > 0 ? limit : KEPT_NOTIFICATIONS;
  }

  /**
   * Numbers a notification and keeps it; answers its number.
   */
  add(message: Readonly<Record<string, unknown>>): number {
    this.#last++;
    this.#entries.push({ id: this.#last, message });
    if (this.#entries.length > this.#limit) this.#entries.shift();
    return this.#last;
  }

  /**
   * The number of the last notification sent, or 0 before any.
   */
  get last(): number {
    return this.#last;
  }

  /**
   * The notifications after `seen`, the last number the agent saw: none when it is up to date,
   * or null when they are no longer all kept or `seen` is not a number this log gave (from
   * the future, negative, not a whole number).
   */
  since(seen: number): readonly LoggedNotification[] | null {
    if (!Number.isSafeInteger(seen) || seen < 0 || seen > this.#last) return null;
    const first = this.#entries[0]?.id ?? this.#last + 1;
    if (seen + 1 < first) return null;
    return this.#entries.filter((entry) => entry.id > seen);
  }
}

/**
 * Reads a `Last-Event-ID` header: the number in it, or null when there is none or it is not a
 * plain whole number.
 */
export function readLastEventId(header: string | null): number | null {
  if (header === null || !/^\d{1,15}$/.test(header.trim())) return null;
  return Number(header.trim());
}
