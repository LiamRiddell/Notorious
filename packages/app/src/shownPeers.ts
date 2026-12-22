/**
 * @module
 * Who the board draws a cursor for (#154, ADR-0147). View, Collaborators' cursors hides other
 * people's cursors; an agent's cursor stays, drawn faint, because every agent on the canvas has a
 * visible cursor (the agent safety rule in collaboration.md). Who is here, locks and selections
 * are drawn either way. Reaction pills are drawn only while reactions are not held back for the
 * alpha (ADR-0421).
 */
import type { PresenceEntry } from "./types.ts";
import { showReactionPills } from "@notorious/canvas";
import { PAGE_PLUGINS, pageFeatureIsOn, REACTIONS_FEATURE } from "./pagePlugins.ts";

/**
 * Someone else on the board as the scene is handed them: their presence, and whether their cursor
 * is drawn faint because cursors are hidden.
 */
export type ShownPeer = PresenceEntry & { readonly dimmed?: boolean };

/**
 * The others as the scene draws them: every cursor while cursors are `shown`; otherwise a person
 * without a cursor and an agent with theirs, dimmed.
 */
export function shownPeers(
  others: readonly PresenceEntry[],
  shown: boolean,
): readonly ShownPeer[] {
  if (shown) return others;
  return others.map((entry) =>
    entry.kind === "agent" ? { ...entry, dimmed: true } : { ...entry, cursor: null }
  );
}

/**
 * Draws reaction pills now and after every change to the plugins only while reactions are on, and
 * answers how to stop, which also runs `alongside` (the drops' stop it is kept with).
 */
export function followReactions(alongside: () => void): () => void {
  const show = () => showReactionPills(pageFeatureIsOn(REACTIONS_FEATURE));
  show();
  const stop = PAGE_PLUGINS.onChange(show);
  return () => {
    stop();
    alongside();
  };
}
