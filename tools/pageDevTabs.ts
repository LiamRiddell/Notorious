/**
 * @module
 * One page bridge for each browser tab of the development server (parity_08). The core's page
 * bridge belongs to one page: it keeps that page's topics, its event queue and whether it is on
 * screen. Two tabs on one bridge shared all three, so a tab in the background saying it was hidden
 * stopped every board change reaching the tab the person was working in, which went on drawing
 * blocks the board no longer held. Each tab names itself on every call (`?tab=`) with an id it
 * keeps for its lifetime, reloads included, so a request a reloaded tab sends again reaches the
 * bridge that may already have answered it.
 *
 * ```mermaid
 * flowchart LR
 *   A["Tab A ?tab=a"] --> BA["PageBridge a"]
 *   B["Tab B ?tab=b"] --> BB["PageBridge b"]
 *   BA --> CORE["Core"]
 *   BB --> CORE
 * ```
 */

/**
 * The most tabs served at once; the one heard from longest ago is let go for a new one.
 */
export const MAX_TABS = 16;

/**
 * How long a tab may go without a call before its bridge is let go. A tab waits for events at
 * most 25 seconds at a time (EVENT_WAIT_MS), so a tab still open calls well within this.
 */
export const TAB_IDLE_MS = 120_000;

/**
 * What a tab's id may be: what `crypto.randomUUID` makes, or any short run of letters, digits and
 * dashes. Anything else names no tab.
 */
const TAB_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * The tab a request to the development server names, or null when it names none that reads.
 */
export function tabOf(url: URL): string | null {
  const tab = url.searchParams.get("tab");
  return tab !== null && TAB_ID.test(tab) ? tab : null;
}

/**
 * What a tab's bridge must do for its tab to be let go.
 */
export interface ClosableBridge {
  close(): void;
}

/**
 * One tab's bridge and when the tab last called.
 */
interface TabEntry<Bridge> {
  readonly bridge: Bridge;
  seen: number;
}

/**
 * The bridges of the tabs the development server serves, one each, made when a tab first calls.
 */
export class TabBridges<Bridge extends ClosableBridge> {
  readonly #make: () => Bridge;
  readonly #now: () => number;
  readonly #limit: number;
  readonly #idleMs: number;
  readonly #tabs = new Map<string, TabEntry<Bridge>>();

  constructor(
    make: () => Bridge,
    now: () => number = Date.now,
    limit: number = MAX_TABS,
    idleMs: number = TAB_IDLE_MS,
  ) {
    this.#make = make;
    this.#now = now;
    this.#limit = Math.max(1, Math.floor(limit));
    this.#idleMs = idleMs;
  }

  /**
   * The bridge of `tab`, made when the tab is new. Tabs not heard from for TAB_IDLE_MS are let
   * go first, and past the limit the one heard from longest ago is let go too. A tab let go that
   * calls again gets a new bridge, which tells it to start over, so its page reads every board
   * afresh.
   */
  of(tab: string): Bridge {
    const now = this.#now();
    this.#sweep(now);
    const found = this.#tabs.get(tab);
    if (found !== undefined) {
      // Taken out and put back, so the map runs from the tab heard from longest ago.
      this.#tabs.delete(tab);
      found.seen = now;
      this.#tabs.set(tab, found);
      return found.bridge;
    }
    while (this.#tabs.size >= this.#limit) this.#letGo(this.#tabs.keys().next().value);
    const entry = { bridge: this.#make(), seen: now };
    this.#tabs.set(tab, entry);
    return entry.bridge;
  }

  /**
   * How many tabs are served now.
   */
  get size(): number {
    return this.#tabs.size;
  }

  /**
   * Hands each tab's bridge to `visit`, such as to say a new build is served.
   */
  each(visit: (bridge: Bridge) => void): void {
    for (const entry of this.#tabs.values()) visit(entry.bridge);
  }

  /**
   * Lets every tab go.
   */
  close(): void {
    for (const tab of [...this.#tabs.keys()]) this.#letGo(tab);
  }

  #sweep(now: number): void {
    for (const [tab, entry] of this.#tabs) {
      if (now - entry.seen > this.#idleMs) this.#letGo(tab);
    }
  }

  #letGo(tab: string | undefined): void {
    if (tab === undefined) return;
    const entry = this.#tabs.get(tab);
    this.#tabs.delete(tab);
    entry?.bridge.close();
  }
}
