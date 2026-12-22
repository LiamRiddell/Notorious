/**
 * @module
 * Hearing "Bring everyone to me" (#151, ADR-0153): each writer's presence carries how many times
 * it has asked everyone on the board to come to its view, and the watcher answers who asked
 * since it last looked. Someone first seen sets their count without asking, so joining a board
 * never moves the view to a summons made before; a count that changes in either direction is a
 * new summons, so one that starts again from 1 past its limit still counts. Only people summon,
 * since an agent has no screen to bring anyone to, and each person at most once every
 * SUMMON_GAP_MS, so a hostile writer cannot keep everyone's view jumping.
 */
import { MAX_SUMMONS } from "@notorious/protocol";
import { type PresenceEntry, translate as translateCore } from "@notorious/app/plugin";
import { translate } from "./presenceWords.ts";

/**
 * The person's next summon count after `count` (#151): one more, or 1 again past MAX_SUMMONS,
 * which others still hear as a change.
 */
export function nextSummon(count: number): number {
  return Number.isInteger(count) && count >= 0 && count < MAX_SUMMONS ? count + 1 : 1;
}

/**
 * The shortest time between two summonses from one person that are both heard, in
 * milliseconds; a change sooner is noted and passed over.
 */
export const SUMMON_GAP_MS = 2_000;

/**
 * What the watcher keeps for each person: their last count and when they last summoned.
 */
interface Heard {
  count: number;
  at: number;
}

/**
 * Notes each writer's summon count and answers who has just asked everyone to come to them.
 */
export class SummonWatcher {
  readonly #heard = new Map<string, Heard>();

  /**
   * Takes everyone else on the board at `now`: the person whose count changed since the last
   * call, the last such in the list when several did, or null. Whoever left is forgotten.
   */
  heard(entries: readonly PresenceEntry[], now: number): PresenceEntry | null {
    let summoner: PresenceEntry | null = null;
    const here = new Set<string>();
    for (const entry of entries) {
      here.add(entry.session);
      const count = entry.summon ?? 0;
      const before = this.#heard.get(entry.session);
      // Someone first seen, or whose count is unchanged, asks nothing.
      if (before === undefined) {
        this.#heard.set(entry.session, { count, at: Number.NEGATIVE_INFINITY });
        continue;
      }
      if (before.count === count) continue;
      before.count = count;
      if (entry.kind !== "person" || now - before.at < SUMMON_GAP_MS) continue;
      before.at = now;
      summoner = entry;
    }
    for (const session of this.#heard.keys()) {
      if (!here.has(session)) this.#heard.delete(session);
    }
    return summoner;
  }
}

/**
 * What the board says when `name` brings everyone to their view.
 */
export function summonedText(name: string): string {
  const trimmed = name.trim();
  return translate("brg.summoned", {
    name: trimmed === "" ? translateCore("act.someone") : trimmed,
  });
}
