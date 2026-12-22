/**
 * @module
 * What a selection plan asks of the board about bringing people to an agent's view (#184,
 * ADR-0227), kept apart from the actor: only an agent may bring, only people on the board can be
 * brought, and the same person at most once every BRING_AGAIN_MS.
 */
import { BRING_AGAIN_MS, type SelectionPlan } from "@notorious/commands";
import {
  type Bring,
  MAX_BROUGHT,
  type Peer,
  type PresenceEntry,
  refusal,
  type ServerMessage,
} from "@notorious/protocol";

/**
 * The writer a bring is for, as the actor keeps it.
 */
export interface BringingWriter {
  readonly client: { readonly peer: Peer; send(message: ServerMessage): void };
  presence: PresenceEntry;
  /**
   * When it last brought each person, by their session.
   */
  readonly broughtAt: Map<string, number>;
}

/**
 * Carries out what a plan asks of the board about bringing people (#184, ADR-0227): only an
 * agent may, only people on this board can be brought, and the same person is brought at most
 * once every BRING_AGAIN_MS. `people` are the sessions of the people on the board. Answers the presence change and a note for the agent, or null with
 * the refusal sent. A plan that brings no one changes nothing.
 */
export function applyBring(
  member: BringingWriter,
  id: number,
  plan: SelectionPlan,
  people: readonly string[],
  now: number,
): { readonly presence: { bring?: Bring }; readonly note: string | null } | null {
  const ask = plan.bring;
  if (ask === undefined) return { presence: {}, note: null };
  // Only an agent brings people this way; a person's window sends its own bring in presence.
  if (member.client.peer.kind !== "agent") {
    member.client.send(refusal(id, "invalid", "only an agent can bring people to its view"));
    return null;
  }
  if (ask.release) {
    const { bring: _released, ...rest } = member.presence;
    member.presence = rest;
    return { presence: {}, note: null };
  }
  const unknown = (ask.sessions ?? []).filter((session) => !people.includes(session));
  if (unknown.length > 0) {
    member.client.send(refusal(
      id,
      "missing",
      `${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not a person on this board`,
    ));
    return null;
  }
  return limitBring(member, id, ask.sessions ?? people, ask.sessions === null, now);
}

/**
 * Applies the per-person limit to a bring: people brought less than BRING_AGAIN_MS ago stay out
 * (and stay in the bring they are already in), named in the note. When every person asked for
 * is limited the bring is refused `rate_limited` with the longest wait.
 */
function limitBring(
  member: BringingWriter,
  id: number,
  asked: readonly string[],
  everyone: boolean,
  now: number,
): { readonly presence: { bring?: Bring }; readonly note: string | null } | null {
  const waits = new Map<string, number>();
  for (const session of asked) {
    const last = member.broughtAt.get(session);
    if (last !== undefined && now - last < BRING_AGAIN_MS) {
      waits.set(session, BRING_AGAIN_MS - (now - last));
    }
  }
  if (asked.length > 0 && waits.size === asked.length) {
    member.client.send(refusal(
      id,
      "rate_limited",
      "you brought those people less than 30 seconds ago; wait and bring them again",
      [],
      Math.max(...waits.values()),
    ));
    return null;
  }
  const fresh = asked.filter((session) => !waits.has(session));
  for (const session of fresh) member.broughtAt.set(session, now);
  // A person already in the bring stays in it, so a repeat does not release them.
  const staying = member.presence.bring?.sessions.filter((session) => waits.has(session)) ?? [];
  const sessions = [...new Set([...fresh, ...staying])].slice(0, MAX_BROUGHT);
  const whole = everyone && waits.size === 0;
  const note = waits.size === 0
    ? null
    : `left out, brought less than 30 seconds ago: ${[...waits.keys()].join(", ")}`;
  return { presence: { bring: { everyone: whole, sessions: whole ? [] : sessions } }, note };
}
