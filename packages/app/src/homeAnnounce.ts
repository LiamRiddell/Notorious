/**
 * @module
 * What Home says to a screen reader when its list of boards changes (design 4.2.4, #1732): a new
 * sort, Starred only turned on or off, and boards added or removed, in plain words and once per
 * change. The words come from a polite status region that is always on the page, so a change that
 * the eyes see in a glide or a fade is heard too. The reading of a change is pure; the page keeps
 * the last list and says the result.
 */
import type { TreeEntry } from "./types.ts";
import type { Translate } from "./language.ts";
import type { HomeSort } from "@notorious/protocol";

/**
 * The list as Home last drew it: the sort and filter in force and the boards, in order.
 */
export interface ListSnapshot {
  readonly sort: HomeSort;
  readonly starredOnly: boolean;
  readonly boards: readonly TreeEntry[];
  /**
   * The project the boards belong to; another project's boards are a new list, not a change.
   */
  readonly project?: string;
  /**
   * The ids of every board of the project, shown or not. A board that leaves a filtered list but
   * is still here (un-starred under Starred only) was not removed.
   */
  readonly everyId?: ReadonlySet<string>;
}

/**
 * Whether two lists are the same boards in the same order, found in one pass that builds nothing.
 */
export function sameBoards(one: readonly TreeEntry[], other: readonly TreeEntry[]): boolean {
  if (one === other) return true;
  if (one.length !== other.length) return false;
  return one.every((entry, at) => entry.id === other[at]?.id && entry.name === other[at]?.name);
}

/**
 * What to say for the move from `before` to `now`, or null when nothing a person would want to
 * hear changed (the same boards, whatever else about them). A new sort says the sort and the count,
 * the filter says whether only starred boards show, and a change of boards says which came or
 * went: by name for one, by count for more.
 */
export function announcementFor(
  before: ListSnapshot,
  now: ListSnapshot,
  say: Translate,
): string | null {
  const count = now.boards.length;
  // Another project's boards are a different list, so none of them came or went.
  if (before.project !== now.project) return null;
  // The filter and the sort are the person's own choices and are said first, with the count.
  if (before.starredOnly !== now.starredOnly) {
    return say(now.starredOnly ? "home.announce.starredOnly" : "home.announce.allBoards", {
      count,
    });
  }
  if (before.sort !== now.sort) {
    return say("home.announce.sorted", { sort: say(`home.sort.${now.sort}`), count });
  }
  // Under the same sort and filter only a change of boards is news.
  if (sameBoards(before.boards, now.boards)) return null;
  const was = new Set(before.boards.map((entry) => entry.id));
  const is = new Set(now.boards.map((entry) => entry.id));
  const added = now.boards.filter((entry) => !was.has(entry.id));
  const removed = before.boards.filter((entry) => !is.has(entry.id));
  // The same boards in another order are a reorder, which the glide shows and nothing needs to say.
  if (added.length === 0 && removed.length === 0) return null;
  if (removed.length === 0) {
    const only = added[0];
    return added.length === 1 && only !== undefined
      ? say("home.announce.added", { name: only.name })
      : say("home.announce.addedMany", { count: added.length });
  }
  if (added.length === 0) {
    const only = removed[0];
    // Boards still in the project that left the list (un-starred under Starred only) were not removed.
    const every = now.everyId;
    if (every !== undefined && removed.every((entry) => every.has(entry.id))) {
      return removed.length === 1 && only !== undefined
        ? say("home.announce.unstarred", { name: only.name })
        : say("home.announce.unstarredMany", { count: removed.length });
    }
    return removed.length === 1 && only !== undefined
      ? say("home.announce.removed", { name: only.name })
      : say("home.announce.removedMany", { count: removed.length });
  }
  return say("home.announce.changed", { count });
}

/**
 * The words the status region holds after the list moves from `before` to `now`: the new words for
 * a change worth saying, the words `previous` for a draw that changed nothing worth saying, and
 * nothing for another project's list, so a screen reader never hears the boards of the project
 * just left reported as removed.
 */
export function wordsAfter(
  before: ListSnapshot,
  now: ListSnapshot,
  say: Translate,
  previous: string,
): string {
  if (before.project !== now.project) return "";
  return announcementFor(before, now, say) ?? previous;
}
