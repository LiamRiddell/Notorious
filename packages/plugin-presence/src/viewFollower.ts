/**
 * @module
 * The follower that keeps the person's camera on a leader (#153, ADR-0151): told who is on the
 * board each time presence changes, it glides the camera to the leader's area when that moved,
 * and stops on the person's own press or wheel on the board, on any view command, on Escape or
 * Stop, or when the leader leaves, saying so. It also answers "Bring everyone to me" from
 * someone else (#151, ADR-0153), going to their view once. When the person's own move ends a
 * follow, it offers the way back to that leader until they follow anyone, decline it, or the
 * leader leaves (#1254, ADR-0227 fourth addendum). The board controller and the Storybook
 * harness each make one through the presence plugin's board part, so a story runs exactly what the
 * app runs.
 */
import type { BoardMessage } from "@notorious/app/plugin";
import {
  type Camera,
  type FollowedPeer,
  type PresenceEntry,
  type Rect,
  type Viewport,
} from "@notorious/app/plugin";
import { translate } from "./presenceWords.ts";
import { addressedBy, broughtText, releasedText } from "./bringing.ts";
import { SUMMON_GAP_MS, summonedText, SummonWatcher } from "./summonWatcher.ts";
import { cameraMoved, FOLLOW_GLIDE_MS, followTarget } from "./viewFollowing.ts";
import { DURATION } from "@notorious/ui/motion";

/**
 * The chrome over the board that a press keeps following through (#151, ADR-0152): the rail,
 * the people bar and the zoom card (each a `data-region`), the follow pill, and any toolbar,
 * menu or dialog drawn inside the board.
 */
export const FOLLOW_KEEPING_CHROME =
  "[data-region], [data-follow-pill], [role='toolbar'], [role='menu'], [role='dialog']";

/**
 * Whether an event's target is part of the chrome floating over the board rather than the board
 * itself. A target that is not an element (a test's stand-in board) is the board.
 */
export function onChrome(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest(FOLLOW_KEEPING_CHROME) !== null;
}

/**
 * What a follower reads and moves: the camera, the window, the blocks, and where it says what
 * happened.
 */
export interface FollowHost {
  camera(): Camera | null;
  viewport(): Viewport;
  /**
   * Eases the camera to `camera` over `duration` milliseconds, or jumps with reduced motion.
   */
  glide(camera: Camera, duration: number): void;
  /**
   * Where block `id` is drawn, for following an agent's selection.
   */
  blockRect(id: string): Rect | undefined;
  /**
   * The person's own session, which is never followed.
   */
  ownSession(): string | null;
  /**
   * Shows a message in the board's status line.
   */
  say(message: BoardMessage): void;
  /**
   * Who is followed now, or null; the board's frame and pill show it.
   */
  following(leader: FollowedPeer | null): void;
  /**
   * The time now in milliseconds, for spacing summonses; the page's clock when left out.
   */
  now?(): number;
  /**
   * Whether the person allows others to bring them to their view (#184); true when left out.
   */
  allowsBringing?(): boolean;
  /**
   * Whether the person is in the middle of something a view jump would spoil: editing text or
   * pressing on the board (#184). A bring waits until this is false; false when left out.
   */
  busy?(): boolean;
  /**
   * Shows the bring counting down before this device follows it, or clears it with null (#184).
   */
  bringNotice?(notice: BringNotice | null): void;
  /**
   * Offers the way back to the leader the person moved away from, or clears it with null
   * (#1254): the board's "You left Ayo's view" pill shows it.
   */
  awayFrom?(leader: FollowedPeer | null): void;
  /**
   * How long a bring is shown before it is followed, in milliseconds; NOT_NOW_MS when left out.
   */
  noticeMs?(): number;
  /**
   * Calls `run` after `ms` milliseconds; answers how to cancel. The page's timers when left out.
   */
  after?(ms: number, run: () => void): () => void;
}

/**
 * How long a bring is shown, with its Not now, before this device follows it (#184).
 */
export const NOT_NOW_MS = 3_000;

/**
 * How often a counting notice is looked at again, in milliseconds.
 */
export const NOTICE_TICK_MS = 250;

/**
 * The bring counting down: who brings, and the whole seconds left before it is followed.
 */
export interface BringNotice {
  readonly session: string;
  readonly name: string;
  readonly seconds: number;
}

/**
 * How long the view takes to reach someone who brought everyone to them (#151): as long as any
 * flight to a place, since a summons may be far away; a jump with reduced motion.
 */
export const SUMMON_GLIDE_MS: number = DURATION["duration-slow"];

/**
 * Why a follow was refused: the session is the person's own, or nobody else on the board has it.
 */
export type FollowRefusal = "own" | "unknown";

/**
 * Why following again was refused (#1254): there is no leader to go back to, or the leader is
 * no longer on the board.
 */
export type FollowAgainRefusal = "none" | "unknown";

/**
 * The leader the person moved away from (#1254), and whether they were followed because that
 * leader was bringing the person, so going back rejoins the bring.
 */
interface AwayFrom {
  readonly leader: FollowedPeer;
  readonly brought: boolean;
}

/**
 * Keeps the person's camera on one leader at a time.
 */
export class ViewFollower {
  readonly #host: FollowHost;
  #peers: readonly PresenceEntry[] = [];
  #leader: FollowedPeer | null = null;
  #steered: Camera | null = null;
  readonly #summons = new SummonWatcher();
  /**
   * The person bringing this one now and followed because of it (#184), or null.
   */
  #brought: string | null = null;
  /**
   * People whose current bring the person turned down by stopping; forgotten when it ends.
   */
  readonly #declined = new Set<string>();
  /**
   * When each person's bring last moved this view, so one flipping on and off cannot keep it
   * jumping.
   */
  readonly #broughtAt = new Map<string, number>();
  /**
   * The bring waiting to be followed: its bringer, and when its countdown ends (null while the
   * person is busy and the countdown has not started).
   */
  #pending: { readonly session: string; readonly name: string; due: number | null } | null = null;
  #cancelTick: (() => void) | null = null;
  /**
   * The leader the person's own move took them away from, offered as the way back (#1254).
   */
  #away: AwayFrom | null = null;

  constructor(host: FollowHost) {
    this.#host = host;
  }

  /**
   * Who is followed now, or null.
   */
  get leader(): FollowedPeer | null {
    return this.#leader;
  }

  /**
   * The leader the person moved away from and can go back to (#1254), or null.
   */
  get awayFrom(): FollowedPeer | null {
    return this.#away?.leader ?? null;
  }

  /**
   * Starts following `session` and goes to its area now; refused for the person's own session
   * and for one nobody on the board has. Following someone else first stops the one before.
   */
  follow(session: string): FollowRefusal | null {
    if (session === this.#host.ownSession()) return "own";
    const entry = this.#peers.find((peer) => peer.session === session);
    if (entry === undefined) return "unknown";
    this.#cancelPending();
    this.#brought = null;
    this.#setAway(null);
    this.#leader = { session, name: entry.name, kind: entry.kind };
    this.#steered = null;
    this.#host.following(this.#leader);
    this.#steer(entry);
    return null;
  }

  /**
   * Stops following; false when nobody was followed.
   */
  stop(): boolean {
    if (this.#leader === null) return false;
    // Stopping a followed bring turns it down until that person stops bringing (#184).
    if (this.#brought === this.#leader.session) this.#declined.add(this.#brought);
    this.#brought = null;
    this.#leader = null;
    this.#steered = null;
    this.#host.following(null);
    return true;
  }

  /**
   * Stops following because the person moved the view themselves (#1254): a press or a wheel on
   * the board, a view command, the minimap. It ends the follow as `stop` does, and offers the
   * way back to that leader. False when nobody was followed.
   */
  moveAway(): boolean {
    const leader = this.#leader;
    if (leader === null) return false;
    const brought = this.#brought === leader.session;
    this.stop();
    this.#setAway({ leader, brought });
    return true;
  }

  /**
   * Follows again the leader the person moved away from (#1254). A leader who was bringing the
   * person and still is takes them back into that bring, so it ends when they stop bringing.
   * Refused "none" with no leader to go back to, and "unknown" for one no longer on the board.
   */
  followAgain(): FollowAgainRefusal | null {
    const away = this.#away;
    if (away === null) return "none";
    const entry = this.#peers.find((peer) => peer.session === away.leader.session);
    if (entry === undefined) {
      this.#setAway(null);
      return "unknown";
    }
    const rejoin = away.brought && addressedBy([entry], this.#host.ownSession()).length > 0;
    if (this.follow(entry.session) !== null) return "unknown";
    // Back in the bring: it is no longer turned down, and ends when they stop bringing.
    if (rejoin) {
      this.#declined.delete(entry.session);
      this.#brought = entry.session;
    }
    return null;
  }

  /**
   * Drops the way back to the leader the person moved away from (#1254): they stay where they
   * are. False when none was offered.
   */
  stayHere(): boolean {
    if (this.#away === null) return false;
    this.#setAway(null);
    return true;
  }

  /**
   * Sets the leader offered as the way back, telling the host when it changes.
   */
  #setAway(away: AwayFrom | null): void {
    if (this.#away === null && away === null) return;
    this.#away = away;
    this.#host.awayFrom?.(away?.leader ?? null);
  }

  /**
   * Drops the way back when it no longer leads anywhere: its leader left the board, or the bring
   * the person was in when they moved away has ended. Nothing is said, since nothing moved.
   */
  #checkAway(entries: readonly PresenceEntry[]): void {
    const away = this.#away;
    if (away === null) return;
    const entry = entries.find((peer) => peer.session === away.leader.session);
    const bringEnded = away.brought && entry !== undefined &&
      addressedBy([entry], this.#host.ownSession()).length === 0;
    if (entry === undefined || bringEnded) this.#setAway(null);
  }

  /**
   * Takes who else is on the board now: the leader's new area is followed, and a leader no
   * longer here ends following, with a message saying so.
   */
  peers(entries: readonly PresenceEntry[]): void {
    this.#peers = entries;
    const summoner = this.#summons.heard(entries, this.#host.now?.() ?? performance.now());
    if (summoner !== null) this.#answer(summoner);
    this.#brings(entries);
    this.#checkAway(entries);
    const leader = this.#leader;
    if (leader === null) return;
    const entry = entries.find((peer) => peer.session === leader.session);
    if (entry === undefined) {
      this.stop();
      this.#host.say(translate("vf.left", { name: leader.name }));
      return;
    }
    this.#steer(entry);
  }

  /**
   * Answers the people bringing this one to their view (#184, ADR-0227): the first not turned
   * down, not heard within SUMMON_GAP_MS, and not waiting on something the person is doing is
   * followed, and the follow ends when that person stops bringing. A person who stops bringing
   * is forgotten, so their next bring is heard afresh. Nothing happens while the setting is off.
   */
  #brings(entries: readonly PresenceEntry[]): void {
    const addressers = addressedBy(entries, this.#host.ownSession());
    const sessions = new Set(addressers.map((entry) => entry.session));
    for (const session of [...this.#declined]) {
      if (!sessions.has(session)) this.#declined.delete(session);
    }
    const brought = this.#brought;
    if (brought !== null && !sessions.has(brought)) this.#release(brought, entries);
    if (this.#host.allowsBringing?.() === false) {
      this.#cancelPending();
      return;
    }
    // A waiting bring is kept while its bringer still asks and has not been turned down.
    const now = this.#clock();
    const stillAsking = this.#pending !== null && sessions.has(this.#pending.session) &&
      !this.#declined.has(this.#pending.session);
    if (!stillAsking) this.#cancelPending();
    if (this.#pending === null) {
      // Otherwise the first bringer not turned down, not just heard and not already followed.
      const next = addressers.find((entry) =>
        !this.#declined.has(entry.session) && entry.session !== this.#brought &&
        now - (this.#broughtAt.get(entry.session) ?? Number.NEGATIVE_INFINITY) >= SUMMON_GAP_MS
      );
      if (next === undefined) return;
      this.#pending = { session: next.session, name: next.name, due: null };
    }
    this.#tick();
  }

  /**
   * The time now in milliseconds.
   */
  #clock(): number {
    return this.#host.now?.() ?? performance.now();
  }

  /**
   * Moves the waiting bring on: it counts down only while the person is not busy (a busy person
   * is not interrupted, and the count starts afresh when they are free), shows the seconds left,
   * and is followed when it reaches zero, if its bringer still asks.
   */
  #tick(): void {
    this.#cancelTick?.();
    this.#cancelTick = null;
    const pending = this.#pending;
    if (pending === null) return;
    // A busy person sees nothing and loses nothing: the count starts when they are free.
    if (this.#host.busy?.() === true) {
      pending.due = null;
      this.#host.bringNotice?.(null);
      this.#later();
      return;
    }
    // The count runs from the first free look, then shows whole seconds until it reaches zero.
    const length = this.#host.noticeMs?.() ?? NOT_NOW_MS;
    pending.due ??= this.#clock() + length;
    const left = pending.due - this.#clock();
    if (left > 0) {
      this.#host.bringNotice?.({
        session: pending.session,
        name: pending.name,
        seconds: Math.ceil(left / 1000),
      });
      this.#later();
      return;
    }
    this.#pending = null;
    this.#host.bringNotice?.(null);
    this.#commit(pending.session);
  }

  /**
   * Looks at the waiting bring again shortly.
   */
  #later(): void {
    const after = this.#host.after ?? ((ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });
    this.#cancelTick = after(NOTICE_TICK_MS, () => this.#tick());
  }

  /**
   * Follows the person whose bring ran out its countdown, if they still bring this one.
   */
  #commit(session: string): void {
    const entry = this.#peers.find((peer) => peer.session === session);
    if (entry === undefined || !addressedBy([entry], this.#host.ownSession()).length) return;
    this.#broughtAt.set(session, this.#clock());
    this.follow(session);
    this.#brought = session;
    this.#host.say(broughtText(entry.name));
  }

  /**
   * Drops the waiting bring and its notice, and the timer that was counting it.
   */
  #cancelPending(): void {
    this.#cancelTick?.();
    this.#cancelTick = null;
    if (this.#pending === null) return;
    this.#pending = null;
    this.#host.bringNotice?.(null);
  }

  /**
   * Turns down the bring counting down: its bringer is not followed, and their bring is not
   * offered again until they stop bringing. False when none was counting.
   */
  notNow(): boolean {
    const pending = this.#pending;
    if (pending === null) return false;
    this.#declined.add(pending.session);
    this.#cancelPending();
    return true;
  }

  /**
   * Ends following a person who stopped bringing this one, saying so; a bring that left the
   * board is not announced, since leaving has its own message.
   */
  #release(session: string, entries: readonly PresenceEntry[]): void {
    this.#brought = null;
    if (this.#leader?.session !== session) return;
    const name = this.#leader.name;
    const here = entries.some((entry) => entry.session === session);
    this.stop();
    if (here) this.#host.say(releasedText(name));
  }

  /**
   * Goes to the view of someone who brought everyone to it (#151, ADR-0153), once, over
   * SUMMON_GLIDE_MS: following anyone else stops first, and the board says who brought them.
   */
  #answer(summoner: PresenceEntry): void {
    this.#host.say(summonedText(summoner.name));
    // The leader's own summons is already followed: the view is on its way there.
    if (this.#leader?.session === summoner.session) return;
    this.stop();
    const camera = this.#host.camera();
    if (camera === null) return;
    const target = followTarget(
      summoner,
      camera,
      this.#host.viewport(),
      (id) => this.#host.blockRect(id),
    );
    if (target !== null) this.#host.glide(target, SUMMON_GLIDE_MS);
  }

  /**
   * Stops following on a press or a wheel on `target` (the board's canvas), heard before the
   * board's own handlers; a pointer that only moves is not heard, and nor is a press on the
   * chrome floating over the board (`onChrome`), so opening a person's menu or a zoom card's
   * menu keeps following until a command moves the view. Returns the function that stops
   * listening. A stand-in board that cannot be listened to (a test's) is passed over.
   */
  listen(target: EventTarget): () => void {
    if (typeof target.addEventListener !== "function") return () => {};
    // The person's own press or wheel moves them away, so the way back is offered (#1254).
    const stop = (event: Event) => {
      if (!onChrome(event.target)) this.moveAway();
    };
    const options = { capture: true, passive: true };
    target.addEventListener("pointerdown", stop, options);
    target.addEventListener("wheel", stop, options);
    return () => {
      target.removeEventListener("pointerdown", stop, options);
      target.removeEventListener("wheel", stop, options);
    };
  }

  /**
   * Glides to the leader's area when it moved by more than a screen pixel since the last glide.
   */
  #steer(entry: PresenceEntry): void {
    const camera = this.#host.camera();
    if (camera === null) return;
    const target = followTarget(
      entry,
      camera,
      this.#host.viewport(),
      (id) => this.#host.blockRect(id),
    );
    if (target === null || !cameraMoved(this.#steered, target)) return;
    this.#steered = target;
    this.#host.glide(target, FOLLOW_GLIDE_MS);
  }
}
