/**
 * @module
 * The presence plugin's part of one open board (ADR-0364, ADR-0373): following someone's view
 * (#153) and the way back (#1254), bringing people to the person's view and being brought (#184,
 * ADR-0227), the cursor chat (#985, ADR-0238) and floating emoji (#984, ADR-0237). Told of
 * everyone else's presence by the board, it moves the board's camera through its host, adds the
 * person's `bring`, `follows`, `chat` and `floating` to their presence, and shows what it does in
 * the shown presence the frames, pills, chat box and emoji layer read. The board makes one as it
 * opens and closes it with the board.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGED["changed(others)"] --> FOLLOWER["ViewFollower"]
 *   CHANGED --> FLOATS["BoardFloats"]
 *   CURSORS["cursors(others)"] --> CHAT["BoardChat"]
 *   FOLLOWER -->|"glide"| HOST["BoardPartHost: the camera"]
 *   FOLLOWER --> SHOWN["SHOWN_PRESENCE"]
 *   CHAT --> SHOWN
 *   FLOATS --> SHOWN
 *   PART["presence()"] -->|"bring, follows, chat, floating"| SEND["The person's presence"]
 * ```
 */
import type { FloatingEmoji } from "@notorious/protocol";
import {
  type BoardPart,
  type BoardPartHost,
  type FollowedPeer,
  type PluginPresence,
  type PresenceEntry,
  useBoardStore,
} from "@notorious/app/plugin";
import {
  bringFor,
  type Bringing,
  NOT_FOLLOWING_AFTER_MS,
  notFollowing,
  notFollowingText,
} from "./bringing.ts";
import type { ChatRefusal } from "./cursorChat.ts";
import { BoardChat } from "./presenceChat.ts";
import { BoardFloats } from "./presenceFloats.ts";
import { type PresenceShownStore, SHOWN_PRESENCE } from "./presenceShown.ts";
import { type FollowAgainRefusal, type FollowRefusal, ViewFollower } from "./viewFollower.ts";

/**
 * One board's presence features, as the presence plugin keeps them.
 */
export class PresenceBoardPart implements BoardPart {
  readonly #host: BoardPartHost;
  readonly #shown: PresenceShownStore;
  readonly #follower: ViewFollower;
  readonly #chat: BoardChat;
  readonly #floats: BoardFloats;
  /**
   * Who the person is bringing to their view now (#184), or null.
   */
  #bring: Bringing | null = null;
  #whoCameTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * The other people and agents on the board, as last changed.
   */
  #others: readonly PresenceEntry[] = [];
  #unlisten: () => void = () => {};
  readonly #stopTop: () => void;

  constructor(host: BoardPartHost, shown: PresenceShownStore = SHOWN_PRESENCE) {
    this.#host = host;
    this.#shown = shown;
    // A pill at the top middle sends the timer card and the like below it.
    this.#stopTop = shown.subscribe(() => {
      const now = shown.shown;
      const top = now.following !== null || now.bringing !== null || now.awayFrom !== null;
      useBoardStore.getState().setTopMiddle("presence", top);
    });
    this.#chat = new BoardChat(host, (chat) => this.#shown.set(this, { chat }));
    this.#floats = new BoardFloats(host, (floater) => this.#shown.addFloater(this, floater));
    this.#follower = new ViewFollower({
      camera: () => host.camera(),
      viewport: () => host.viewport(),
      glide: (camera, duration) => host.glide(camera, duration),
      blockRect: (id) => host.blockRect(id),
      ownSession: () => this.#ownSession(),
      say: (message) => host.say(message),
      following: (leader) => {
        this.#shown.set(this, { following: leader });
        // Presence tells the one followed, who counts who has come (#184).
        host.send();
      },
      bringNotice: (notice) => this.#shown.set(this, { bringNotice: notice }),
      awayFrom: (leader) => this.#shown.set(this, { awayFrom: leader }),
      allowsBringing: () => host.allowsBringing(),
      busy: () => host.busy(),
    });
  }

  /**
   * The person's own session, or null before presence names it.
   */
  #ownSession(): string | null {
    const session = this.#host.self().session;
    return session === "" ? null : session;
  }

  /**
   * Whose view the person follows, or null.
   */
  get following(): FollowedPeer | null {
    return this.#follower.leader;
  }

  /**
   * Who the person is bringing to their view now, or null.
   */
  get bringing(): Bringing | null {
    return this.#bring;
  }

  /**
   * The fields the person's presence carries for these features now.
   */
  presence(): PluginPresence {
    const leader = this.#follower.leader;
    const chat = this.#chat.text;
    const floating = this.#floats.floating;
    return {
      ...(this.#bring === null ? {} : { bring: this.#bring }),
      ...(leader === null ? {} : { follows: leader.session }),
      ...(chat === null ? {} : { chat }),
      ...(floating === null ? {} : { floating }),
    };
  }

  /**
   * Everyone else changed: the leader is followed, a bring answered, emoji floated.
   */
  changed(others: readonly PresenceEntry[]): void {
    this.#others = others;
    this.#follower.peers(others);
    this.#floats.heard(others);
  }

  /**
   * Everyone else with the chat messages still within their time (#985).
   */
  cursors(others: readonly PresenceEntry[], now: number): readonly PresenceEntry[] {
    return this.#chat.cursors(others, now);
  }

  /**
   * The person's own press or wheel on the board ends following someone's view (#153).
   */
  drawn(surface: EventTarget): void {
    this.#unlisten();
    this.#unlisten = this.#follower.listen(surface);
  }

  /**
   * The person moved the view: following stops, offering the way back (#1254).
   */
  personMoved(): void {
    this.#follower.moveAway();
  }

  /**
   * Escape stops following, else drops the way back; false when there was neither.
   */
  dismiss(): boolean {
    return this.#follower.stop() || this.#follower.stayHere();
  }

  /**
   * Follows the view of the person or agent with presence session `session` (#153); the reason
   * when that is refused.
   */
  follow(session: string): FollowRefusal | null {
    return this.#follower.follow(session);
  }

  /**
   * Stops following someone's view; false when nobody was followed.
   */
  unfollow(): boolean {
    return this.#follower.stop();
  }

  /**
   * Follows again the leader the person moved away from (#1254); the reason when refused.
   */
  followAgain(): FollowAgainRefusal | null {
    return this.#follower.followAgain();
  }

  /**
   * Drops the way back to the leader the person moved away from; false when none was offered.
   */
  stayHere(): boolean {
    return this.#follower.stayHere();
  }

  /**
   * Turns down the bring counting down now (#184, ADR-0227); false when none was.
   */
  notNow(): boolean {
    return this.#follower.notNow();
  }

  /**
   * Brings everyone else on the board, or only `sessions`, to the person's view (#184,
   * ADR-0227): presence carries who is brought until `release`, and each one whose settings
   * allow it follows this view. Named sessions that are all the person's own bring no one.
   * Returns whether anyone is being brought.
   */
  summon(sessions?: readonly string[]): boolean {
    const bring = bringFor(sessions, this.#ownSession());
    this.#bring = bring;
    this.#shown.set(this, { bringing: bring });
    this.#host.send();
    this.#checkWhoCame(bring);
    return bring !== null;
  }

  /**
   * Stops bringing people to the person's view; false when no one was brought.
   */
  release(): boolean {
    if (this.#bring === null) return false;
    this.#bring = null;
    this.#checkWhoCame(null);
    this.#shown.set(this, { bringing: null });
    this.#host.send();
    return true;
  }

  /**
   * Some seconds after the person brings named people, tells them who has not come (#184): the
   * check is dropped when they stop bringing, bring anew or close the board.
   */
  #checkWhoCame(bring: Bringing | null): void {
    if (this.#whoCameTimer !== null) clearTimeout(this.#whoCameTimer);
    this.#whoCameTimer = null;
    if (bring === null || bring.everyone) return;
    this.#whoCameTimer = setTimeout(() => {
      this.#whoCameTimer = null;
      const names = notFollowing(this.#bring, this.#others, this.#ownSession());
      if (names.length > 0) this.#host.say(notFollowingText(names));
    }, NOT_FOLLOWING_AFTER_MS);
  }

  /**
   * Floats `emoji` from the person's pointer for everyone on the board (#984, ADR-0237);
   * "too_soon" when the last was sent less than FLOAT_GAP_MS ago.
   */
  floatEmoji(emoji: FloatingEmoji): "too_soon" | null {
    return this.#floats.float(emoji);
  }

  /**
   * Opens or closes the floating emoji picker at the bottom of the board (#984).
   */
  toggleEmojiPicker(): void {
    this.#shown.set(this, { emojiPickerOpen: !this.#shown.shown.emojiPickerOpen });
  }

  /**
   * Opens the cursor chat input at the pointer (#985, ADR-0238).
   */
  openChat(): void {
    this.#chat.open();
  }

  /**
   * Shows `typed` next to the person's cursor on every screen for a few seconds; why it was
   * refused, else null.
   */
  say(typed: string): ChatRefusal | null {
    return this.#chat.say(typed);
  }

  /**
   * The board is closing: following and the way back end, no timer runs on, and nothing of this
   * board is shown.
   */
  close(): void {
    if (this.#whoCameTimer !== null) clearTimeout(this.#whoCameTimer);
    this.#whoCameTimer = null;
    this.#unlisten();
    this.#unlisten = () => {};
    this.#follower.stop();
    this.#follower.stayHere();
    this.#chat.close();
    // Clearing tells the top middle what shows now, before the part stops hearing it.
    this.#shown.clear(this);
    this.#stopTop();
  }
}

/**
 * Makes the presence plugin's part for one open board.
 */
export function presenceBoardPart(host: BoardPartHost): PresenceBoardPart {
  return new PresenceBoardPart(host);
}
