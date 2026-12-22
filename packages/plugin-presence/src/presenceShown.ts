/**
 * @module
 * What the board on screen shows of the person's presence features (#153, #184, #984, #985),
 * kept by the presence plugin itself (ADR-0364) rather than in the app's board store: whose view
 * the person follows, the leader they moved away from, who they bring, the bring counting down,
 * the cursor chat box, the emoji rising and whether the emoji picker is open. The open board's
 * part sets it, and the frames, pills, chat box and emoji layer read it. Only the part that set it
 * can clear it, so a board closing after the next one opened never takes the next board's away.
 */
import { useSyncExternalStore } from "react";
import { MAX_FLOATING_SHOWN } from "@notorious/protocol";
import type { FollowedPeer } from "@notorious/app/plugin";
import type { Bringing } from "./bringing.ts";
import type { ChatBox } from "./cursorChat.ts";
import type { Floater } from "./floatingEmoji.ts";
import type { BringNotice } from "./viewFollower.ts";

/**
 * Everything the presence plugin shows over the board now.
 */
export interface PresenceShown {
  /**
   * Whose view the person follows (#153), or null: the board's frame and pill show it.
   */
  readonly following: FollowedPeer | null;
  /**
   * The leader the person moved away from and can go back to (#1254), or null.
   */
  readonly awayFrom: FollowedPeer | null;
  /**
   * Who the person brings to their own view (#184), or null: the board's ring and banner show it.
   */
  readonly bringing: Bringing | null;
  /**
   * The bring now counting down before this device follows it (#184), or null.
   */
  readonly bringNotice: BringNotice | null;
  /**
   * The cursor chat box (#985): the input while the person types, then their sent message until
   * it fades; null when neither shows.
   */
  readonly chat: ChatBox | null;
  /**
   * The emoji rising over the canvas now (#984), oldest first, at most MAX_FLOATING_SHOWN.
   */
  readonly floaters: readonly Floater[];
  /**
   * Whether the floating emoji picker is open at the bottom of the board (#984).
   */
  readonly emojiPickerOpen: boolean;
}

/**
 * What shows while no board has said: nothing followed, brought, typed or rising.
 */
export const NOTHING_SHOWN: PresenceShown = Object.freeze({
  following: null,
  awayFrom: null,
  bringing: null,
  bringNotice: null,
  chat: null,
  floaters: Object.freeze([]),
  emojiPickerOpen: false,
});

/**
 * Every field of what shows, for telling whether a change changed anything.
 */
const SHOWN_FIELDS: readonly (keyof PresenceShown)[] = Object.freeze([
  "following",
  "awayFrom",
  "bringing",
  "bringNotice",
  "chat",
  "floaters",
  "emojiPickerOpen",
]);

/**
 * The shown presence and the part that set it, with the views that draw it.
 */
export class PresenceShownStore {
  #shown: PresenceShown = NOTHING_SHOWN;
  #setBy: object | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * What shows now.
   */
  get shown(): PresenceShown {
    return this.#shown;
  }

  /**
   * Changes the fields `change` names for the board part `by`; nothing is told when none differs.
   */
  set(by: object, change: Partial<PresenceShown>): void {
    this.#setBy = by;
    this.change(change);
  }

  /**
   * Changes the fields `change` names, from a view drawing them (the chat box's Escape), leaving
   * who set what shows as it is.
   */
  change(change: Partial<PresenceShown>): void {
    const next: PresenceShown = { ...this.#shown, ...change };
    if (SHOWN_FIELDS.every((key) => next[key] === this.#shown[key])) return;
    this.#shown = next;
    this.#tell();
  }

  /**
   * Adds one rising emoji, keeping the newest MAX_FLOATING_SHOWN.
   */
  addFloater(by: object, floater: Floater): void {
    this.set(by, { floaters: [...this.#shown.floaters, floater].slice(-MAX_FLOATING_SHOWN) });
  }

  /**
   * Takes away the emoji `id`, whose flight is over.
   */
  endFloater(id: number): void {
    const floaters = this.#shown.floaters.filter((one) => one.id !== id);
    if (floaters.length === this.#shown.floaters.length) return;
    this.#shown = { ...this.#shown, floaters };
    this.#tell();
  }

  /**
   * Shows nothing, when `by` is the part that set what shows.
   */
  clear(by: object): void {
    if (this.#setBy !== by) return;
    this.#setBy = null;
    if (this.#shown === NOTHING_SHOWN) return;
    this.#shown = NOTHING_SHOWN;
    this.#tell();
  }

  /**
   * Calls `listener` after each change; answers how to stop.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The page's one shown presence: one board is on screen at a time.
 */
export const SHOWN_PRESENCE: PresenceShownStore = new PresenceShownStore();

/**
 * What shows now, drawn again as it changes.
 */
export function usePresenceShown(store: PresenceShownStore = SHOWN_PRESENCE): PresenceShown {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.shown,
    () => store.shown,
  );
}
