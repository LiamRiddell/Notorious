/**
 * @module
 * Whether two lists of the other people on a board show the same (#151): the board draws their
 * cursors again only when something it shows changed, since the core echoes the person's own
 * pointer many times a second. It compares the presence fields the protocol names, those of the
 * presence plugin's features among them, so the board stays the one that decides when to draw.
 */
import { sameRect } from "@notorious/common";
import type { Floating } from "@notorious/protocol";
import type { PresenceEntry } from "./types.ts";

/**
 * Whether two coordinates are the same, NaN being the same as itself.
 */
function sameNumber(first: number | undefined, second: number | undefined): boolean {
  return first === second || (Number.isNaN(first) && Number.isNaN(second));
}

/**
 * A `bring` as presence carries it (the protocol's `BRING`), read only.
 */
type SameBring = { readonly everyone: boolean; readonly sessions: readonly string[] };

/**
 * Whether two `bring` values ask for the same: both none, or the same reach and sessions.
 */
export function sameBring(
  first: SameBring | undefined,
  second: SameBring | undefined,
): boolean {
  if (first === undefined || second === undefined) return first === second;
  return first.everyone === second.everyone && first.sessions.length === second.sessions.length &&
    first.sessions.every((session, index) => second.sessions[index] === session);
}

/**
 * Whether two presence entries carry the same floating emoji: both none, or the same emoji and
 * count.
 */
export function sameFloating(
  first: Floating | undefined,
  second: Floating | undefined,
): boolean {
  if (first === undefined || second === undefined) return first === second;
  return first.emoji === second.emoji && first.count === second.count;
}

/**
 * Whether two lists of other people show the same: the same people, names, kinds, cursors,
 * selections, views, summon counts and brings in the same order. Their board timers are left
 * out: the timer keeper reads those, and a running one's resend each second redraws nothing.
 */
export function samePresence(
  first: readonly PresenceEntry[],
  second: readonly PresenceEntry[],
): boolean {
  if (first.length !== second.length) return false;
  return first.every((one, index) => {
    const other = second[index];
    if (other === undefined) return false;
    return one.session === other.session && one.name === other.name && one.kind === other.kind &&
      sameNumber(one.cursor?.x, other.cursor?.x) && sameNumber(one.cursor?.y, other.cursor?.y) &&
      (one.cursor === null) === (other.cursor === null) &&
      one.selection.length === other.selection.length &&
      one.selection.every((id, at) => other.selection[at] === id) &&
      sameRect(one.view ?? null, other.view ?? null) && one.summon === other.summon &&
      sameBring(one.bring, other.bring) && one.follows === other.follows &&
      one.chat === other.chat &&
      sameFloating(one.floating, other.floating);
  });
}
