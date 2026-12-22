/**
 * @module
 * The `people` resource of a board (#1254, ADR-0227 fourth addendum): who is on the board with
 * the agent, the part of the board each person has on screen, whom each follows, and who is
 * bringing the agent to their view. It is how an agent is brought along: a person's Bring to me
 * or Bring everyone to me names the agent's session, the agent has no screen to move, so it is
 * told here, with the view to work in, and it is how an agent finds the sessions it names to
 * `board.presence.summon`. It reads the presence the agent's connection already hears.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Person
 *   participant Server as Collaboration server
 *   participant Gateway
 *   participant Agent
 *   Person->>Server: presence, bring names the agent
 *   Server-->>Gateway: presence (every writer)
 *   Gateway-->>Agent: notifications/resources/updated .../people (at most once a second)
 *   Agent->>Gateway: resources/read .../people
 *   Gateway-->>Agent: you, people, bringingYou
 * ```
 *
 * The boundary: presence moves about once a frame, so an agent is told only when who is here or
 * who brings it changes, at most once every PEOPLE_GAP_MS, never for a cursor that moved. What a
 * writer says about itself (its name, its view, whom it follows) is a hint, as on every screen.
 */
import type { PresenceEntry } from "@notorious/protocol";

/**
 * The least time between two notifications of one board's people to one agent, in milliseconds:
 * a hostile writer turning a bring on and off every frame reaches the agent once a second.
 */
export const PEOPLE_GAP_MS = 1_000;

/**
 * One writer on the board as the people resource shows it.
 */
export interface BoardPerson {
  readonly session: string;
  readonly name: string;
  readonly kind: PresenceEntry["kind"];
  /**
   * The part of the board on their screen, or null for a writer with none (an agent).
   */
  readonly view:
    | { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
    | null;
  /**
   * The session whose view they follow, or null.
   */
  readonly follows: string | null;
  /**
   * Whether they are bringing the agent to their view now: their bring names everyone or the
   * agent's session.
   */
  readonly bringingYou: boolean;
}

/**
 * What the people resource reads: the agent's own session, everyone else on the board, and the
 * sessions bringing the agent to their view, in the order presence lists them.
 */
export interface BoardPeople {
  readonly you: string;
  readonly people: readonly BoardPerson[];
  readonly bringingYou: readonly string[];
}

/**
 * Whether `entry` brings the session `own` to their view: a bring of everyone, or one that names
 * `own`. Never the entry of `own` itself.
 */
export function bringsAgent(entry: PresenceEntry, own: string): boolean {
  if (own === "" || entry.session === own || entry.bring === undefined) return false;
  return entry.bring.everyone || entry.bring.sessions.includes(own);
}

/**
 * The people resource of a board from its presence, as the agent with session `own` reads it.
 */
export function boardPeople(presence: readonly PresenceEntry[], own: string): BoardPeople {
  const people = presence
    .filter((entry) => entry.session !== own)
    .map((entry): BoardPerson => ({
      session: entry.session,
      name: entry.name,
      kind: entry.kind,
      view: entry.view ?? null,
      follows: entry.follows ?? null,
      bringingYou: bringsAgent(entry, own),
    }));
  const bringingYou = people.filter((person) => person.bringingYou).map((person) => person.session);
  return { you: own, people, bringingYou };
}

/**
 * What a notification of the people resource is about: who is on the board and who brings the
 * agent. Two presences with the same key read the same to an agent that is not following views.
 */
export function attentionKey(presence: readonly PresenceEntry[], own: string): string {
  const here = presence.filter((entry) => entry.session !== own)
    .map((entry) => [entry.session, entry.kind, entry.name, bringsAgent(entry, own)]);
  return JSON.stringify(here);
}

/**
 * What a watch needs: how it tells the agent, the clock, and a timer it can cancel.
 */
export interface PeopleWatchHost {
  /**
   * Sends the notification, with who brings the agent now and how many others are here.
   */
  send(meta: { readonly bringingYou: readonly string[]; readonly people: number }): void;
  now(): number;
  /**
   * Calls `run` after `ms` milliseconds; answers how to cancel.
   */
  after(ms: number, run: () => void): () => void;
}

/**
 * One agent's watch of one board's people: it hears every presence the connection hears and
 * tells the agent when the attention key changed, at most once every PEOPLE_GAP_MS. A change
 * inside the gap is held and told when the gap ends, if it still differs from what was told.
 */
export class PeopleWatch {
  readonly #host: PeopleWatchHost;
  #told: string;
  #toldAt = Number.NEGATIVE_INFINITY;
  #latest: { readonly presence: readonly PresenceEntry[]; readonly own: string } | null = null;
  #cancel: (() => void) | null = null;
  #stopped = false;

  /**
   * Starts watching from `presence`, which the agent is taken to know already.
   */
  constructor(host: PeopleWatchHost, presence: readonly PresenceEntry[], own: string) {
    this.#host = host;
    this.#told = attentionKey(presence, own);
  }

  /**
   * The board's presence now, as the agent's connection heard it.
   */
  hear(presence: readonly PresenceEntry[], own: string): void {
    if (this.#stopped) return;
    this.#latest = { presence, own };
    if (this.#cancel !== null) return;
    const wait = this.#toldAt + PEOPLE_GAP_MS - this.#host.now();
    if (wait <= 0) {
      this.#tell();
      return;
    }
    // Inside the gap: one timer, which reads the latest presence when it fires.
    this.#cancel = this.#host.after(wait, () => {
      this.#cancel = null;
      this.#tell();
    });
  }

  /**
   * Tells the agent about the latest presence when its key differs from the last one told.
   */
  #tell(): void {
    const latest = this.#latest;
    if (this.#stopped || latest === null) return;
    const key = attentionKey(latest.presence, latest.own);
    if (key === this.#told) return;
    this.#told = key;
    this.#toldAt = this.#host.now();
    const read = boardPeople(latest.presence, latest.own);
    this.#host.send({ bringingYou: read.bringingYou, people: read.people.length });
  }

  /**
   * Stops the watch: a held notification is dropped and later presence is ignored.
   */
  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = null;
  }
}
