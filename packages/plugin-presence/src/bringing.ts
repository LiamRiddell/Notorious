/**
 * @module
 * Bringing people to your view (#184, ADR-0227): the pure rules behind it. A person's presence
 * carries `bring` while they bring everyone else, or named people, to the part of the board
 * they are looking at; whoever it addresses follows them, if their device settings allow it.
 * These helpers read who is addressed, say what the banner and the notice say, and build the
 * `bring` a command asks for, so the controller, the follower and the roster all agree.
 */
import { MAX_BROUGHT } from "@notorious/protocol";
import { type PresenceEntry, translate as translateCore } from "@notorious/app/plugin";
import { translate } from "./presenceWords.ts";

/**
 * Who the person is bringing now, as the board holds it: everyone else, or named sessions.
 */
export type Bringing = {
  readonly everyone: boolean;
  readonly sessions: readonly string[];
};

/**
 * Whether `entry` is bringing the session `own` to their view: a person, or an agent through
 * `board.presence.summon` (the board's actor sets an agent's `bring`, and no other source can),
 * whose `bring` names everyone or lists `own`. Never the entry of `own` itself.
 */
export function bringsTo(entry: PresenceEntry, own: string | null): boolean {
  if (own === null || entry.session === own) return false;
  const bring = entry.bring;
  if (bring === undefined) return false;
  return bring.everyone || bring.sessions.includes(own);
}

/**
 * The people bringing `own` to their view, in the order presence lists them.
 */
export function addressedBy(
  entries: readonly PresenceEntry[],
  own: string | null,
): PresenceEntry[] {
  return entries.filter((entry) => bringsTo(entry, own));
}

/**
 * The `bring` that asks for everyone, or for the named `sessions` (the person's own session and
 * repeats left out, at most MAX_BROUGHT kept). Null when `sessions` is given but names no one,
 * since bringing no one is not bringing.
 */
export function bringFor(
  sessions: readonly string[] | undefined,
  own: string | null,
): Bringing | null {
  if (sessions === undefined) return { everyone: true, sessions: [] };
  const named = [...new Set(sessions)].filter((session) => session !== own).slice(0, MAX_BROUGHT);
  return named.length === 0 ? null : { everyone: false, sessions: named };
}

/**
 * What the banner over the board says while the person brings others to their view.
 */
export function bringingText(
  bringing: Bringing,
  peers: readonly PresenceEntry[],
  own: string | null = null,
): string {
  const followers = followersOf(peers, own);
  const count = followers === 0 ? "" : translate("brg.followers", { n: followers });
  if (bringing.everyone) return translate("brg.everyone", { count });
  const here = peers.filter((peer) => bringing.sessions.includes(peer.session));
  const [only] = here;
  if (here.length === 1 && only !== undefined) {
    const name = only.name.trim();
    return translate("brg.one", { name: name === "" ? translate("brg.someone") : name, count });
  }
  return translate("brg.many", { n: here.length, count });
}

/**
 * How long after a bring starts the person who brought is told who has not come, in milliseconds:
 * the notice's count plus time to arrive.
 */
export const NOT_FOLLOWING_AFTER_MS = 4_500;

/**
 * How many people follow the session `own` (#184): persons whose presence says `follows` it,
 * never counting `own` itself.
 */
export function followersOf(entries: readonly PresenceEntry[], own: string | null): number {
  if (own === null) return 0;
  let count = 0;
  for (const entry of entries) {
    if (entry.kind === "person" && entry.session !== own && entry.follows === own) count += 1;
  }
  return count;
}

/**
 * The names of the people `bringing` names that are on the board and do not follow `own`: those
 * who turned the bring down, have it off, or have not arrived. Only a bring of named people is
 * answered this way, since a bring of everyone shows the count. Anyone not on the board is left
 * out, and an agent is never named.
 */
export function notFollowing(
  bringing: Bringing | null,
  entries: readonly PresenceEntry[],
  own: string | null,
): string[] {
  if (bringing === null || bringing.everyone || own === null) return [];
  return entries
    .filter((entry) =>
      entry.kind === "person" && entry.session !== own &&
      bringing.sessions.includes(entry.session) &&
      entry.follows !== own
    )
    .map((entry) => entry.name.trim() === "" ? translateCore("act.someone") : entry.name.trim());
}

/**
 * What the board says to the person bringing others when some did not come.
 */
export function notFollowingText(names: readonly string[]): string {
  const [first] = names;
  if (first === undefined) return "";
  if (names.length === 1) return translate("brg.notOne", { name: first });
  return translate("brg.notMany", { name: first, n: names.length - 1 });
}

/**
 * What the board says when `name` brings the person to their view.
 */
export function broughtText(name: string): string {
  const trimmed = name.trim();
  return translate("brg.brought", {
    name: trimmed === "" ? translateCore("act.someone") : trimmed,
  });
}

/**
 * The longest name a notice shows before it ends in an ellipsis, in characters.
 */
export const NOTICE_NAME_MAX = 40;

/**
 * What the notice says while a bring counts down: who wants the person to follow them, and the
 * whole seconds left (never below 1).
 */
export function noticeText(name: string, seconds: number): string {
  const trimmed = name.trim();
  const letters = [...trimmed];
  const shown = trimmed === ""
    ? translateCore("act.someone")
    : letters.length > NOTICE_NAME_MAX
    ? `${letters.slice(0, NOTICE_NAME_MAX - 1).join("")}…`
    : trimmed;
  const left = Number.isFinite(seconds) ? Math.max(1, Math.floor(seconds)) : 1;
  return translate("brg.wants", { name: shown, left });
}

/**
 * What the board says when `name` stops bringing the person.
 */
export function releasedText(name: string): string {
  const trimmed = name.trim();
  return translate("brg.stopped", {
    name: trimmed === "" ? translateCore("act.someone") : trimmed,
  });
}
