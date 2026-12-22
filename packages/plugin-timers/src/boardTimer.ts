/**
 * @module
 * The board timer's model (#993, ADR-0240): a countdown everyone on a board sees, carried in the
 * presence of the person who started it. A timer is kept as the time it had left when it was last
 * measured (`left`, at `at` on this page's own clock), its whole length and whether it is paused,
 * so the time left now is worked out on demand and nothing ticks. No two clocks are ever compared:
 * a timer heard from someone else is counted down from the moment its presence arrived here, so
 * a sender whose clock is wrong still shows the right time left. One timer shows per board: the
 * person's own, else the one started most recently by someone else, ties going to the lower
 * session id. Every function clamps what it is given (negative, NaN, Infinity, over 6 hours,
 * `left` over `length`) and never throws.
 *
 * ```mermaid
 * flowchart LR
 *   CMD["app.timer.* on the person's page"] --> OWN["Own timer: startTimer, pauseTimer, resumeTimer, addMinute"]
 *   OWN -->|"toPresence(now)"| PRESENCE["Presence: left, length, paused"]
 *   PRESENCE -->|"fromPresence(entry, receivedAt)"| HEARD["HeardTimers on each other page"]
 *   OWN & HEARD --> SHOWN["shownTimer: the one the card draws"]
 * ```
 */
import { MAX_TIMER_MS, type PresenceTimer } from "@notorious/protocol";
import { formatsFor, type PresenceEntry } from "@notorious/app/plugin";
import { translate } from "./timerWords.ts";

/**
 * One minute, in milliseconds: what Add a minute adds.
 */
export const MINUTE_MS = 60_000;

/**
 * The longest timer, in milliseconds: 6 hours.
 */
export const TIMER_MAX_MS = MAX_TIMER_MS;

/**
 * How far a timer heard again may drift from the one kept before it is taken afresh, in
 * milliseconds: below this, the delivery time of a presence message is noise.
 */
export const TIMER_DRIFT_MS = 250;

/**
 * How often a running timer's presence is sent again, in milliseconds, so a person who joins the
 * board late hears a time left that is at most this old.
 */
export const TIMER_RESEND_MS = 1_000;

/**
 * A board timer as a page keeps it: `left` milliseconds were left at `at` on the page's own clock,
 * of `length` in all; a paused timer keeps its `left`.
 */
export interface BoardTimer {
  readonly left: number;
  readonly length: number;
  readonly paused: boolean;
  readonly at: number;
}

/**
 * The timer the card draws, and whose it is.
 */
export interface ShownTimer {
  readonly timer: BoardTimer;
  /**
   * The presence session of the person who started it.
   */
  readonly owner: string;
  /**
   * Their name, as presence gives it.
   */
  readonly name: string;
  /**
   * Whether it is the person's own, which only they can pause, extend or stop.
   */
  readonly own: boolean;
}

/**
 * Something the person does to their own timer, as the `app.timer.*` commands ask.
 */
export type TimerChange =
  | { readonly kind: "start"; readonly minutes: number; readonly seconds?: number }
  | { readonly kind: "pause" }
  | { readonly kind: "resume" }
  | { readonly kind: "add_minute" }
  | { readonly kind: "stop" };

/**
 * A duration as whole milliseconds from 0 to TIMER_MAX_MS: NaN and negatives are 0, Infinity and
 * anything longer is 6 hours.
 */
export function clampDuration(value: number): number {
  if (typeof value !== "number" || Number.isNaN(value) || value <= 0) return 0;
  return Math.min(TIMER_MAX_MS, Math.round(value));
}

/**
 * A clock reading that is a finite number, or 0.
 */
function clockTime(value: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * A timer of `minutes` and `seconds` started at `now`: running, with all of it left. The length is
 * clamped to 0 to 6 hours.
 */
export function startTimer(minutes: number, now: number, seconds = 0): BoardTimer {
  const length = clampDuration(minutes * MINUTE_MS + seconds * 1_000);
  return { left: length, length, paused: false, at: clockTime(now) };
}

/**
 * The milliseconds `timer` has left at `now`: what it held when paused, else what it held at
 * `at` less the time since, never below 0 nor above its length. A clock that went backwards
 * counts as no time gone.
 */
export function timeLeft(timer: BoardTimer, now: number): number {
  const length = clampDuration(timer.length);
  const held = Math.min(clampDuration(timer.left), length);
  if (timer.paused) return held;
  const gone = Math.max(0, clockTime(now) - clockTime(timer.at));
  return Math.max(0, held - gone);
}

/**
 * Whether `timer` has run out at `now`.
 */
export function timerEnded(timer: BoardTimer, now: number): boolean {
  return timeLeft(timer, now) === 0;
}

/**
 * `timer` paused at `now`, holding the time it has left; a paused timer stays as it is.
 */
export function pauseTimer(timer: BoardTimer, now: number): BoardTimer {
  if (timer.paused) return timer;
  const length = clampDuration(timer.length);
  return { left: timeLeft(timer, now), length, paused: true, at: clockTime(now) };
}

/**
 * `timer` running again from `now` with the time it held; a running timer stays as it is.
 */
export function resumeTimer(timer: BoardTimer, now: number): BoardTimer {
  if (!timer.paused) return timer;
  const length = clampDuration(timer.length);
  return { left: timeLeft(timer, now), length, paused: false, at: clockTime(now) };
}

/**
 * `timer` with one more minute, paused or running: a minute more left and a minute longer, each
 * capped at 6 hours, `left` never past `length`.
 */
export function addMinute(timer: BoardTimer, now: number): BoardTimer {
  const length = clampDuration(clampDuration(timer.length) + MINUTE_MS);
  const left = Math.min(length, clampDuration(timeLeft(timer, now) + MINUTE_MS));
  return { left, length, paused: timer.paused, at: clockTime(now) };
}

/**
 * No timer: what stopping one leaves.
 */
export function stopTimer(): null {
  return null;
}

/**
 * The person's timer after `change` at `now`. Starting replaces any timer; the rest act on the
 * one there is and leave none as none.
 */
export function changeTimer(
  timer: BoardTimer | null,
  change: TimerChange,
  now: number,
): BoardTimer | null {
  if (change.kind === "start") return startTimer(change.minutes, now, change.seconds ?? 0);
  if (timer === null || change.kind === "stop") return stopTimer();
  if (change.kind === "pause") return pauseTimer(timer, now);
  if (change.kind === "resume") return resumeTimer(timer, now);
  return addMinute(timer, now);
}

/**
 * `timer` as presence carries it at `now`: the whole milliseconds left then, its length and
 * whether it is paused. Always a value the protocol reads.
 */
export function toPresence(timer: BoardTimer, now: number): PresenceTimer {
  const length = clampDuration(timer.length);
  return { left: Math.min(length, timeLeft(timer, now)), length, paused: timer.paused === true };
}

/**
 * The timer a presence entry carries, as this page keeps it: `left` counted from `receivedAt`,
 * this page's clock when the presence arrived. Null when the entry carries none. Hostile values
 * are clamped, so a `left` past `length` is the length.
 */
export function fromPresence(
  entry: { readonly timer?: PresenceTimer | undefined },
  receivedAt: number,
): BoardTimer | null {
  const sent = entry.timer;
  if (sent === undefined || sent === null || typeof sent !== "object") return null;
  const length = clampDuration(sent.length);
  const left = Math.min(length, clampDuration(sent.left));
  return { left, length, paused: sent.paused === true, at: clockTime(receivedAt) };
}

/**
 * Whether two timers as presence carries them are the same.
 */
function sameSent(one: PresenceTimer, other: PresenceTimer): boolean {
  return one.left === other.left && one.length === other.length && one.paused === other.paused;
}

/**
 * Whether `fresh`, heard at `now`, says the same as `kept` give or take TIMER_DRIFT_MS: the same
 * length and state, and nearly the same time left.
 */
function nearlySame(kept: BoardTimer, fresh: BoardTimer, now: number): boolean {
  if (kept.paused !== fresh.paused || kept.length !== fresh.length) return false;
  return Math.abs(timeLeft(kept, now) - timeLeft(fresh, now)) < TIMER_DRIFT_MS;
}

/**
 * A timer heard from someone else on the board, with when it started on this page's clock (its
 * running time counted back from when it was heard).
 */
export interface HeardTimer {
  readonly session: string;
  readonly name: string;
  readonly timer: BoardTimer;
  readonly startedAt: number;
  /**
   * The timer as its presence last carried it.
   */
  readonly sent: PresenceTimer;
}

/**
 * The timers the other people on a board run, as their presence brings them. The server sends
 * everyone's presence again whenever anyone's changes, so a timer heard again unchanged keeps
 * the moment it was first heard, and one that differs by less than TIMER_DRIFT_MS keeps it too.
 */
export class HeardTimers {
  readonly #heard = new Map<string, HeardTimer>();

  /**
   * Reads the other people's presence, heard at `now`; returns whether any timer was started,
   * changed or taken away.
   */
  hear(others: readonly PresenceEntry[], now: number): boolean {
    let changed = false;
    const present = new Set<string>();
    for (const entry of others) {
      const sent = entry.timer;
      if (sent === undefined) continue;
      present.add(entry.session);
      const next = this.#next(this.#heard.get(entry.session), entry, sent, now);
      if (next === null) continue;
      this.#heard.set(entry.session, next);
      changed = true;
    }
    // A timer whose owner sent presence without it, or left, is gone.
    for (const session of [...this.#heard.keys()]) {
      if (present.has(session)) continue;
      this.#heard.delete(session);
      changed = true;
    }
    return changed;
  }

  /**
   * What is kept for one person after hearing `sent` from them, or null when nothing changes.
   */
  #next(
    kept: HeardTimer | undefined,
    entry: PresenceEntry,
    sent: PresenceTimer,
    now: number,
  ): HeardTimer | null {
    if (kept !== undefined && sameSent(kept.sent, sent) && kept.name === entry.name) return null;
    const fresh = fromPresence(entry, now);
    if (fresh === null) return null;
    if (kept !== undefined && nearlySame(kept.timer, fresh, now)) {
      // The same timer, sent again: the count already under way stays.
      return { ...kept, name: entry.name, sent };
    }
    const startedAt = now - (fresh.length - fresh.left);
    return { session: entry.session, name: entry.name, timer: fresh, startedAt, sent };
  }

  /**
   * Every timer heard, in no order.
   */
  get timers(): readonly HeardTimer[] {
    return [...this.#heard.values()];
  }

  /**
   * Forgets every timer heard.
   */
  clear(): void {
    this.#heard.clear();
  }
}

/**
 * The timer a board shows: the person's own when they run one, else the one started most
 * recently by someone else (ties to the lower session id), else none.
 */
export function shownTimer(
  own: BoardTimer | null,
  self: { readonly session: string; readonly name: string },
  heard: readonly HeardTimer[],
): ShownTimer | null {
  if (own !== null) return { timer: own, owner: self.session, name: self.name, own: true };
  let best: HeardTimer | null = null;
  for (const candidate of heard) {
    if (best === null || later(candidate, best)) best = candidate;
  }
  if (best === null) return null;
  return { timer: best.timer, owner: best.session, name: best.name, own: false };
}

/**
 * Whether `one` was started after `other`, or at the same time by a lower session id.
 */
function later(one: HeardTimer, other: HeardTimer): boolean {
  if (one.startedAt !== other.startedAt) return one.startedAt > other.startedAt;
  return one.session < other.session;
}

/**
 * Whether two shown timers draw the same.
 */
export function sameShown(one: ShownTimer | null, other: ShownTimer | null): boolean {
  if (one === null || other === null) return one === other;
  const [first, second] = [one.timer, other.timer];
  return one.owner === other.owner && one.name === other.name && one.own === other.own &&
    first.left === second.left && first.length === second.length &&
    first.paused === second.paused && first.at === second.at;
}

/**
 * The time left as the card shows it: whole seconds rounded up, as mm:ss, or h:mm:ss from an
 * hour.
 */
export function timerText(left: number): string {
  const seconds = Math.ceil(clampDuration(left) / 1_000);
  const hours = Math.floor(seconds / 3_600);
  const minutes = String(Math.floor((seconds % 3_600) / 60)).padStart(2, "0");
  const rest = String(seconds % 60).padStart(2, "0");
  return hours === 0 ? `${minutes}:${rest}` : `${hours}:${minutes}:${rest}`;
}

/**
 * The time left in words, for the card's accessible name: "4 minutes 30 seconds left".
 */
export function timerWords(left: number): string {
  const seconds = Math.ceil(clampDuration(left) / 1_000);
  if (seconds === 0) return translate("tmr.up");
  const parts: string[] = [];
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const rest = seconds % 60;
  if (hours > 0) parts.push(translate("tmr.hours", { n: hours }));
  if (minutes > 0) parts.push(translate("tmr.minutes", { n: minutes }));
  if (rest > 0) parts.push(translate("tmr.seconds", { n: rest }));
  return translate("tmr.left", { time: formatsFor().list(parts) });
}
