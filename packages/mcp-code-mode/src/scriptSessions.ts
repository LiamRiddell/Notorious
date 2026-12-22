/**
 * @module
 * Script sessions (ADR-0413 decision 16, #1776): a conversation may keep one short-lived isolate
 * whose top-level variables survive from one run to the next. A session is a child process of its
 * own, pinned to it, holding one QuickJS context whose heap is at most 16 MB. It belongs to one
 * agent key and one conversation (the MCP session), found only by both, so no other conversation
 * and no other key can reach it. It ends when it sits idle for five minutes, when it is thirty
 * minutes old, when the key's scope changes, when the key is revoked or the conversation ends,
 * when a run in it fails (what its variables hold would no longer match the board, which the run
 * applied nothing to), when its process dies, when the app needs the room, and when the app
 * closes. A session that has ended is told to the conversation's next run, in the words of the
 * reason, and never silently replaced.
 *
 * ```mermaid
 * flowchart LR
 *   RUN["A run asks for a session"] --> CLAIM{"claim: key, conversation, scope"}
 *   CLAIM -->|"kept, same scope"| CONTINUE["continue on its context"]
 *   CLAIM -->|"none"| OPEN["pin a child, open"]
 *   CLAIM -->|"expired or scope changed"| END["end it, tell the run, open anew"]
 *   CLAIM -->|"a run under way"| BUSY["refused busy"]
 *   CONTINUE --> PARK["parked: idle timer"]
 *   OPEN --> PARK
 *   PARK -->|"5 min idle, 30 min old, revoke, death"| GONE["ended, remembered for the next run"]
 * ```
 */
import { logFailure } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import type { StartedIsolate } from "./isolateHandle.ts";
import { endWords } from "./isolateHandle.ts";
import {
  MAX_SESSIONS,
  SESSION_IDLE_MS,
  SESSION_TOTAL_MS,
  type SessionEndReason,
} from "./runTypes.ts";

/**
 * The limits on sessions; runTypes.ts's constants unless a test gives others.
 */
export interface SessionLimits {
  readonly idleMs?: number;
  readonly totalMs?: number;
  readonly max?: number;
}

/**
 * How many ended sessions are remembered for the next run to be told of. A conversation that never
 * comes back is forgotten past this, oldest first, so the memory is bounded.
 */
export const REMEMBERED_ENDS = 256;

/**
 * The longest key or conversation name a session is found by. A longer one is refused, so a
 * hostile caller cannot make the table hold a huge string.
 */
export const MAX_SESSION_NAME = 200;

/**
 * One kept session: its pinned host and what it was opened for.
 */
export interface SessionEntry {
  readonly host: StartedIsolate;
  readonly key: string;
  readonly session: string;
  readonly scope: string;
  readonly opened: number;
  busy: boolean;
  lastUsed: number;
  /**
   * Set by a timer that fired while a run was under way: the session ends when the run does.
   */
  expired: SessionEndReason | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  ageTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * What a claim found: a kept session to continue, a place to open one, a run under way in it, or
 * no room. `ended` is the reason a session that existed ended on this claim, or was found ended.
 */
export type Claim =
  | { readonly kind: "continue"; readonly entry: SessionEntry }
  | { readonly kind: "open"; readonly ended?: SessionEndReason }
  | { readonly kind: "busy" }
  | { readonly kind: "full"; readonly ended?: SessionEndReason };

/**
 * The table of kept sessions of one loader.
 */
export class ScriptSessions {
  readonly #entries = new Map<string, SessionEntry>();
  readonly #opening = new Set<string>();
  readonly #ends = new Map<string, SessionEndReason>();
  readonly #idleMs: number;
  readonly #totalMs: number;
  readonly #max: number;
  readonly #release: (host: StartedIsolate) => void;
  #closed = false;

  /**
   * A table that hands a host back to `release` when its session ends, which kills its process.
   */
  constructor(release: (host: StartedIsolate) => void, limits: SessionLimits = {}) {
    this.#release = release;
    this.#idleMs = Math.max(1, limits.idleMs ?? SESSION_IDLE_MS);
    this.#totalMs = Math.max(1, limits.totalMs ?? SESSION_TOTAL_MS);
    this.#max = Math.max(0, Math.floor(limits.max ?? MAX_SESSIONS));
  }

  /**
   * How many sessions are kept now.
   */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * The process ids of the kept sessions' children, for a test that ends one.
   */
  get pids(): readonly number[] {
    return [...this.#entries.values()].map((entry) => entry.host.child.pid);
  }

  /**
   * The name a session is found by: its key and its conversation, so one conversation's name
   * under another key is another session. A name past the limit or empty reads as none.
   */
  static nameOf(key: string, session: string): string | null {
    if (key.length === 0 || session.length === 0) return null;
    if (key.length > MAX_SESSION_NAME || session.length > MAX_SESSION_NAME) return null;
    return `${key.length}:${key}${session}`;
  }

  /**
   * Finds what a run that asks for a session gets. A session past its idle time or its age, or
   * whose scope is not the run's, is ended first; one that ended since the conversation's last run
   * is told. A kept session is marked busy; a place to open one is reserved until `opened` or
   * `abandoned`.
   */
  claim(key: string, session: string, scope: string): Claim {
    const name = ScriptSessions.nameOf(key, session);
    if (name === null || this.#closed) return { kind: "full" };
    const now = performance.now();
    let ended = this.#ends.get(name);
    this.#ends.delete(name);
    const entry = this.#entries.get(name);
    if (entry !== undefined) {
      if (entry.busy) return { kind: "busy" };
      const reason = this.#staleReason(entry, scope, now);
      if (reason === null) return this.#continue(entry);
      // The run is told in its own result, so the reason is not kept for a later one.
      this.#end(entry, reason, false);
      ended = reason;
    }
    if (this.#opening.has(name)) return { kind: "busy" };
    if (this.#entries.size + this.#opening.size >= this.#max && !this.#evictOldest()) {
      return { kind: "full", ...(ended === undefined ? {} : { ended }) };
    }
    this.#opening.add(name);
    return { kind: "open", ...(ended === undefined ? {} : { ended }) };
  }

  /**
   * Why a kept session may not serve this run, or null when it may.
   */
  #staleReason(entry: SessionEntry, scope: string, now: number): SessionEndReason | null {
    if (entry.expired !== null) return entry.expired;
    if (now - entry.opened >= this.#totalMs) return "age";
    if (now - entry.lastUsed >= this.#idleMs) return "idle";
    if (entry.scope !== scope) return "scope";
    return null;
  }

  /**
   * A kept session taken for a run: busy, its timers stopped, its idle watch off.
   */
  #continue(entry: SessionEntry): Claim {
    entry.busy = true;
    this.#stopIdle(entry);
    entry.host.child.onclose = null;
    entry.host.child.onmessage = null;
    return { kind: "continue", entry };
  }

  /**
   * Ends the oldest session no run is using, so a new conversation gets room; false when every one
   * is busy.
   */
  #evictOldest(): boolean {
    let oldest: SessionEntry | null = null;
    for (const entry of this.#entries.values()) {
      if (!entry.busy && (oldest === null || entry.lastUsed < oldest.lastUsed)) oldest = entry;
    }
    if (oldest === null) return false;
    this.#end(oldest, "evicted");
    return true;
  }

  /**
   * Registers the session a claim reserved a place for, busy with the run that opens it.
   */
  opened(key: string, session: string, scope: string, host: StartedIsolate): SessionEntry {
    const name = ScriptSessions.nameOf(key, session);
    if (name === null) {
      throw new UnexpectedError({
        code: "codemode.isolate",
        message: "a session was opened under a name it may not have",
      });
    }
    // The reserved place becomes the session, busy with the run that opened it.
    this.#opening.delete(name);
    const now = performance.now();
    const entry: SessionEntry = {
      host,
      key,
      session,
      scope,
      opened: now,
      busy: true,
      lastUsed: now,
      expired: null,
      idleTimer: null,
      ageTimer: null,
    };
    this.#entries.set(name, entry);
    // The total age is counted from now, whatever the runs do.
    entry.ageTimer = this.#timer(() => this.#aged(entry), this.#totalMs);
    return entry;
  }

  /**
   * Gives up the place a claim reserved: the host could not be started.
   */
  abandoned(key: string, session: string): void {
    const name = ScriptSessions.nameOf(key, session);
    if (name !== null) this.#opening.delete(name);
  }

  /**
   * A run in the session ended well and the host keeps its isolate: the session waits for the
   * next run, ending on its own after the idle time, and its process's death is noticed. Answers
   * the reason it ended instead when it grew too old while the run was under way.
   */
  park(entry: SessionEntry): SessionEndReason | null {
    if (entry.expired !== null) {
      const reason = entry.expired;
      this.#end(entry, reason, false);
      return reason;
    }
    // The session waits: its idle time runs, and a process that dies meanwhile is noticed.
    entry.busy = false;
    entry.lastUsed = performance.now();
    entry.idleTimer = this.#timer(() => this.#idled(entry), this.#idleMs);
    entry.host.child.onmessage = null;
    // A death while it waits is a failure of the isolate: logged, and the session is gone.
    entry.host.child.onclose = (end) => {
      logFailure(
        new UnexpectedError({
          code: "codemode.isolate",
          message: `a session's isolate ended: ${endWords(end)}`,
          context: { reason: end.reason },
        }),
      );
      this.#lost(entry);
    };
    return null;
  }

  /**
   * Ends a session whose run did not end well, or whose process died during the run, and
   * remembers nothing: the run is told in its own result.
   */
  discard(entry: SessionEntry): void {
    this.#end(entry, "failed", false);
  }

  /**
   * Ends every session of a key (its scope was revoked or the key removed, `revoked`) or of a
   * conversation (`ended`); the next run of each is told. Answers how many ended.
   */
  endWhere(
    match: { readonly key?: string; readonly session?: string },
    reason: SessionEndReason,
  ): number {
    let count = 0;
    for (const entry of [...this.#entries.values()]) {
      if (match.key !== undefined && entry.key !== match.key) continue;
      if (match.session !== undefined && entry.session !== match.session) continue;
      this.#end(entry, reason);
      count += 1;
    }
    return count;
  }

  /**
   * Ends every session, as the app closes.
   */
  close(): void {
    this.#closed = true;
    for (const entry of [...this.#entries.values()]) this.#end(entry, "closed", false);
    this.#ends.clear();
    this.#opening.clear();
  }

  #idled(entry: SessionEntry): void {
    entry.idleTimer = null;
    if (!entry.busy) this.#end(entry, "idle");
  }

  #aged(entry: SessionEntry): void {
    entry.ageTimer = null;
    if (entry.busy) entry.expired = "age";
    else this.#end(entry, "age");
  }

  #lost(entry: SessionEntry): void {
    if (this.#entries.get(this.#nameOfEntry(entry)) === entry) this.#end(entry, "lost");
  }

  #nameOfEntry(entry: SessionEntry): string {
    return ScriptSessions.nameOf(entry.key, entry.session) ?? "";
  }

  #timer(action: () => void, ms: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(action, ms);
    // A kept session never holds the process up; the loader's close ends it.
    Deno.unrefTimer(Number(timer));
    return timer;
  }

  #stopIdle(entry: SessionEntry): void {
    if (entry.idleTimer !== null) clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }

  /**
   * Ends a session: its timers stopped, its process killed, and, unless `remember` is false (the
   * run that held it is told in its own result), the reason kept for the conversation's next run.
   */
  #end(entry: SessionEntry, reason: SessionEndReason, remember = true): void {
    const name = this.#nameOfEntry(entry);
    if (this.#entries.get(name) !== entry) return;
    this.#entries.delete(name);
    this.#stopIdle(entry);
    if (entry.ageTimer !== null) clearTimeout(entry.ageTimer);
    entry.ageTimer = null;
    entry.host.child.onclose = null;
    entry.host.child.onmessage = null;
    this.#release(entry.host);
    if (!remember) return;
    this.#ends.set(name, reason);
    // Oldest forgotten first, so the memory of ended sessions never grows without bound.
    while (this.#ends.size > REMEMBERED_ENDS) {
      const first = this.#ends.keys().next();
      if (first.done) break;
      this.#ends.delete(first.value);
    }
  }
}
