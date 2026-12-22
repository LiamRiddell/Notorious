/**
 * @module
 * Who the people bar shows and what each avatar's menu offers (#151, ADR-0152), without React:
 * people before agents, each in the order they arrived; the first three drawn and a count for the
 * rest; who has gone idle; and the rows of a person's menu and of the list of everyone. The bar in
 * `peopleBar.tsx` draws what these answer.
 *
 * ```mermaid
 * flowchart LR
 *   PEERS["Presence: everyone else on the board"] --> ORDER["peopleFirst"] --> SPLIT["rosterOf: three shown, +N"]
 *   PEERS --> CLOCK["ActivityClock: idle after 60 s"]
 *   SPLIT & CLOCK --> BAR["The people bar"]
 *   BAR -->|"an avatar"| MENU["personEntries: the plugins' rows, Go to their cursor"]
 *   BAR -->|"+N"| LIST["everyoneEntries: a row for each, its menu as a submenu"]
 * ```
 */
import { plainText } from "./boardMirror.ts";
import { translate } from "./language.ts";
import type { MenuEntry } from "./overlays.tsx";
import type { PageCall } from "./toolSlots.ts";
import type { PresenceEntry } from "./types.ts";

/**
 * The most avatars drawn before the "+N" button.
 */
export const PEOPLE_SHOWN = 3;

/**
 * How long someone shows no change before their avatar is drawn idle, at half opacity.
 */
export const IDLE_AFTER_MS = 60_000;

/**
 * The most people the list of everyone names; the kit's menus hold 100 rows, and the last says
 * how many more there are.
 */
export const EVERYONE_LISTED = 99;

/**
 * The longest name an avatar's label or a list row shows, in characters.
 */
export const PERSON_NAME_MAX = 64;

/**
 * The farthest board point `app.view.center_on` takes, as its input allows.
 */
const CENTER_LIMIT = 1e9;

/**
 * What an avatar needs of someone: their name and whether they are a person or an agent.
 */
export type Person = Pick<PresenceEntry, "name" | "kind">;

/**
 * Who the bar draws: the avatars shown and how many more there are behind "+N".
 */
export interface Roster {
  readonly shown: readonly PresenceEntry[];
  readonly more: number;
}

/**
 * Everyone, people before agents, each kind in the order presence lists them (the order they
 * arrived), as the reference whiteboard lists collaborators before integrations.
 */
export function peopleFirst(peers: readonly PresenceEntry[]): PresenceEntry[] {
  return [
    ...peers.filter((peer) => peer.kind !== "agent"),
    ...peers.filter((peer) => peer.kind === "agent"),
  ];
}

/**
 * The avatars drawn and the count behind "+N": everyone when PEOPLE_SHOWN or fewer, else the
 * first PEOPLE_SHOWN in `peopleFirst` order and the rest counted.
 */
export function rosterOf(peers: readonly PresenceEntry[]): Roster {
  const ordered = peopleFirst(peers);
  const shown = ordered.slice(0, PEOPLE_SHOWN);
  return { shown, more: ordered.length - shown.length };
}

/**
 * A name as the bar shows it: unsafe characters out, a lone half of a character pair replaced,
 * at most PERSON_NAME_MAX letters, and "Someone" for a name with nothing left to show.
 */
export function personName(name: string): string {
  return plainText(name, PERSON_NAME_MAX).toWellFormed() || translate("ros.someone");
}

/**
 * What an avatar says to a screen reader and in its tooltip: the name, whether it is an agent,
 * and whether it is idle ("Research agent, agent, idle").
 */
export function personLabel(peer: Person, idle: boolean): string {
  return translate("ros.label", {
    name: personName(peer.name),
    agent: peer.kind === "agent" ? "yes" : "no",
    idle: idle ? "yes" : "no",
  });
}

/**
 * What a list row says under a name: "Person" or "Agent", and "idle" while they are.
 */
export function personDescription(peer: PresenceEntry, idle: boolean): string {
  return translate("ros.desc", {
    kind: peer.kind === "agent" ? "agent" : "person",
    idle: idle ? "yes" : "no",
  });
}

/**
 * The board point "Go to their cursor" centers on: their pointer, or null while they have none
 * on the board or it lies past what `app.view.center_on` takes.
 */
export function cursorPoint(peer: PresenceEntry): { x: number; y: number } | null {
  const cursor = peer.cursor;
  if (cursor === null) return null;
  const inside = (value: number) => Number.isFinite(value) && Math.abs(value) <= CENTER_LIMIT;
  return inside(cursor.x) && inside(cursor.y) ? { x: cursor.x, y: cursor.y } : null;
}

/**
 * The rows the plugins add to a person's menu: `first` before Go to their cursor, `last` after
 * it, as the presence plugin adds Follow and Bring to me (ADR-0373).
 */
export interface PersonRows {
  readonly first: readonly MenuEntry[];
  readonly last: readonly MenuEntry[];
}

/**
 * No rows from any plugin.
 */
export const NO_PERSON_ROWS: PersonRows = Object.freeze({ first: [], last: [] });

/**
 * A person's menu: the plugins' first rows, Go to their cursor, which centers the view on their
 * pointer with `app.view.center_on`, dimmed while they have none, and the plugins' last rows.
 */
export function personEntries(
  peer: PresenceEntry,
  run: (call: PageCall) => void,
  rows: PersonRows = NO_PERSON_ROWS,
): MenuEntry[] {
  const point = cursorPoint(peer);
  return [
    ...rows.first,
    // It centers on their pointer, dimmed with no run while they have none to go to.
    {
      label: translate("ros.goToCursor"),
      icon: "mouse-pointer-2",
      disabled: point === null,
      ...(point === null ? { hint: translate("ros.notOnBoard") } : {}),
      ...(point === null
        ? {}
        : { run: () => run({ command: "app.view.center_on", input: point }) }),
    },
    ...rows.last,
  ];
}

/**
 * What the person's own avatar says: their name and "(you)".
 */
export function ownLabel(name: string): string {
  return translate("ros.own", { name: personName(name) });
}

/**
 * The list behind "+N": a row for each person in `peopleFirst` order, named, with their kind and
 * idle state under the name and their menu as its submenu. Past EVERYONE_LISTED people the last
 * row says how many more are on the board.
 */
export function everyoneEntries(
  peers: readonly PresenceEntry[],
  idle: (session: string) => boolean,
  run: (call: PageCall) => void,
  rowsOf: (peer: PresenceEntry) => PersonRows = () => NO_PERSON_ROWS,
): MenuEntry[] {
  const ordered = peopleFirst(peers);
  const listed = ordered.slice(0, EVERYONE_LISTED).map((peer): MenuEntry => ({
    label: personName(peer.name),
    avatar: avatarOf(peer),
    description: personDescription(peer, idle(peer.session)),
    items: personEntries(peer, run, rowsOf(peer)),
  }));
  const rest = ordered.length - listed.length;
  return rest > 0
    ? [...listed, { label: translate("ros.more", { count: rest }), type: "label" }]
    : listed;
}

/**
 * The avatar a list row draws: the name, and the agent glyph for an agent.
 */
export function avatarOf(peer: Person): { readonly name: string; readonly icon?: string } {
  return peer.kind === "agent"
    ? { name: personName(peer.name), icon: "bot" }
    : { name: personName(peer.name) };
}

/**
 * What changes when someone does something on the board: their pointer, their view and their
 * selection, read cheaply (a selection by its size and its ends), since presence is sent many
 * times a second.
 */
function activityMark(peer: PresenceEntry): string {
  const { cursor, view, selection } = peer;
  const pointer = cursor === null ? "-" : `${cursor.x},${cursor.y}`;
  const seen = view === undefined ? "-" : `${view.x},${view.y},${view.w},${view.h}`;
  return `${pointer}|${seen}|${selection.length},${selection[0] ?? ""},${selection.at(-1) ?? ""}`;
}

/**
 * When each person on the board last did something, so an avatar can be drawn idle once they
 * have done nothing for IDLE_AFTER_MS. Told who is here each time presence changes, with the
 * time; forgets whoever left. Someone first seen counts as active then.
 */
export class ActivityClock {
  readonly #last = new Map<string, { mark: string; at: number }>();

  /**
   * Notes who is here at `now`: a changed pointer, view or selection resets their clock.
   */
  seen(peers: readonly PresenceEntry[], now: number): void {
    const here = new Set<string>();
    for (const peer of peers) {
      here.add(peer.session);
      const mark = activityMark(peer);
      const before = this.#last.get(peer.session);
      if (before === undefined || before.mark !== mark) {
        this.#last.set(peer.session, { mark, at: now });
      }
    }
    for (const session of this.#last.keys()) {
      if (!here.has(session)) this.#last.delete(session);
    }
  }

  /**
   * Whether `session` has done nothing for IDLE_AFTER_MS at `now`; someone not seen is not idle.
   */
  idle(session: string, now: number): boolean {
    const last = this.#last.get(session);
    return last !== undefined && now - last.at >= IDLE_AFTER_MS;
  }

  /**
   * How long from `now` until the next person here goes idle, or null when nobody is left to.
   */
  nextIdle(now: number): number | null {
    let soonest: number | null = null;
    for (const { at } of this.#last.values()) {
      const left = at + IDLE_AFTER_MS - now;
      if (left > 0 && (soonest === null || left < soonest)) soonest = left;
    }
    return soonest;
  }
}
