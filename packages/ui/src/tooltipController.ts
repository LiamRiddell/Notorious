/**
 * @module
 * The one tooltip controller (design specification 4.6, #1698, ADR-0430): when a tooltip shows and
 * when it goes, for the tool rail, its pen strip, the islands' buttons and any trigger that wants
 * one. A tooltip shows after `duration-tooltip-delay` of rest on a trigger; at once on the next
 * trigger when one showed or hid less than `duration-tooltip-grace` ago, whichever controller
 * showed it (one group holds the grace and the one tooltip on screen); at once when a trigger
 * takes the keyboard's focus. It hides on pointer leave, pointer down, a key, a pan or scroll, and
 * Escape, and it never shows while the surface the trigger opened is open. After a press or
 * Escape the same trigger shows nothing until the pointer has left it, so a tooltip is never left
 * behind a click. The timing lives here, outside React, with its clock and timers given, so a test
 * steps it without waiting.
 *
 * ```mermaid
 * flowchart LR
 *   HOVER["hover(id)"] --> WAIT{"a tooltip showed or hid within the grace?"}
 *   WAIT -->|"yes"| SHOW["shown(id) at once"]
 *   WAIT -->|"no"| DELAY["after the delay"] --> SHOW
 *   FOCUS["focus(id) from a key"] --> SHOW
 *   HIDE["leave, press, key, pan, escape, block"] --> NONE["shown(null)"]
 *   SHOW --> ONE["one tooltip on screen: the group hides the other controller's"]
 * ```
 */
import { DURATION } from "./motionTokens.ts";

/**
 * How long a hover waits before the first tooltip shows, in milliseconds: the kit's
 * `duration-tooltip-delay`.
 */
export const TOOLTIP_DELAY_MS: number = DURATION["duration-tooltip-delay"];

/**
 * How long after a tooltip shows or hides the next one shows at once, in milliseconds: the kit's
 * `duration-tooltip-grace`.
 */
export const TOOLTIP_GRACE_MS: number = DURATION["duration-tooltip-grace"];

/**
 * The clock and timers the timing runs on: the page's, or a test's.
 */
export interface TooltipClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

/**
 * The page's clock.
 */
export const PAGE_CLOCK: TooltipClock = {
  now: () => performance.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/**
 * What every controller of a page shares: when a tooltip last showed or hid, and which controller
 * has one on screen, so the grace is one rule everywhere and one tooltip shows at a time.
 */
export class TooltipGroup {
  lastSeen = Number.NEGATIVE_INFINITY;
  active: TooltipController | null = null;
}

/**
 * The page's group.
 */
export const PAGE_GROUP: TooltipGroup = new TooltipGroup();

/**
 * Which trigger's tooltip shows, told to `show` (null when none does).
 */
export class TooltipController {
  readonly #clock: TooltipClock;
  readonly #group: TooltipGroup;
  readonly #show: (id: string | null) => void;
  #shown: string | null = null;
  #cancel: () => void = () => {};
  #blocked = false;
  #quiet: string | null = null;
  // The trigger a pending delay will show, for a press or Escape before it shows.
  #pending: string | null = null;

  constructor(
    show: (id: string | null) => void,
    clock: TooltipClock = PAGE_CLOCK,
    group: TooltipGroup = PAGE_GROUP,
  ) {
    this.#show = show;
    this.#clock = clock;
    this.#group = group;
  }

  /**
   * The trigger whose tooltip shows, or null.
   */
  get shown(): string | null {
    return this.#shown;
  }

  #set(id: string | null): void {
    this.#cancel();
    this.#cancel = () => {};
    this.#pending = null;
    if (this.#shown !== null || id !== null) this.#group.lastSeen = this.#clock.now();
    if (this.#shown === id) return;
    this.#shown = id;
    if (id === null) {
      if (this.#group.active === this) this.#group.active = null;
    } else {
      // One tooltip on screen: the controller that had it is told to hide.
      const other = this.#group.active;
      this.#group.active = this;
      if (other !== null && other !== this) other.#hideForOther();
    }
    this.#show(id);
  }

  #hideForOther(): void {
    this.#cancel();
    this.#cancel = () => {};
    this.#pending = null;
    if (this.#shown === null) return;
    this.#shown = null;
    this.#show(null);
  }

  /**
   * The pointer went onto a trigger: its tooltip shows after the delay, or at once within the
   * grace after another one. A trigger pressed or escaped stays quiet until the pointer leaves.
   */
  hover(id: string): void {
    if (this.#blocked || typeof id !== "string" || this.#quiet === id) return;
    const recent = this.#clock.now() - this.#group.lastSeen < TOOLTIP_GRACE_MS;
    if (this.#shown !== null || recent) {
      this.#set(id);
      return;
    }
    this.#cancel();
    this.#pending = id;
    this.#cancel = this.#clock.after(TOOLTIP_DELAY_MS, () => this.#set(id));
  }

  /**
   * A trigger took the keyboard's focus from a key: its tooltip shows at once.
   */
  focus(id: string): void {
    if (!this.#blocked && typeof id === "string" && this.#quiet !== id) this.#set(id);
  }

  /**
   * The pointer or the focus left the triggers: the tooltip hides, and no trigger is quiet.
   */
  leave(): void {
    this.#quiet = null;
    this.#set(null);
  }

  /**
   * The pointer went down: the tooltip hides and its trigger stays quiet until the pointer leaves.
   */
  press(): void {
    this.#quiet = this.#shown ?? this.#pending;
    this.#set(null);
  }

  /**
   * A key was pressed anywhere: the tooltip hides, and a trigger the keyboard then reaches shows
   * its own.
   */
  key(): void {
    this.#set(null);
  }

  /**
   * The board was panned or scrolled: the tooltip hides.
   */
  pan(): void {
    this.#set(null);
  }

  /**
   * Escape: the tooltip hides without moving the focus, and its trigger stays quiet until the
   * pointer leaves or the focus moves.
   */
  escape(): void {
    this.#quiet = this.#shown ?? this.#pending;
    this.#set(null);
  }

  /**
   * A menu, flyout or panel the trigger opened is open or closed: while one is open no tooltip
   * shows.
   */
  block(blocked: boolean): void {
    this.#blocked = blocked;
    if (blocked) this.#set(null);
  }

  /**
   * Stops any timer and gives up the group's one tooltip, for when the surface goes.
   */
  close(): void {
    this.#cancel();
    this.#cancel = () => {};
    if (this.#group.active === this) this.#group.active = null;
  }
}

/**
 * Hears what dismisses a tooltip on `target` (the page passes its document): a press, a key (Escape hides
 * it and keeps its trigger quiet), and a wheel or scroll. Listens in the capture phase so nothing
 * a part does with the event hides it from the controller. Answers the function that stops
 * listening.
 */
export function hearDismissals(
  controller: TooltipController,
  target: EventTarget,
): () => void {
  const press = () => controller.press();
  const key = (event: Event) => {
    if ("key" in event && event.key === "Escape") controller.escape();
    else controller.key();
  };
  const pan = () => controller.pan();
  const options = { capture: true, passive: true } as const;
  target.addEventListener("pointerdown", press, options);
  target.addEventListener("keydown", key, options);
  target.addEventListener("wheel", pan, options);
  target.addEventListener("scroll", pan, options);
  return () => {
    target.removeEventListener("pointerdown", press, options);
    target.removeEventListener("keydown", key, options);
    target.removeEventListener("wheel", pan, options);
    target.removeEventListener("scroll", pan, options);
  };
}
