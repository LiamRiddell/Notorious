/**
 * @module
 * The stories of kinds the alpha holds back (ADR-0560, ADR-0403). A held plugin is not drawn in the
 * alpha, so its stories are not compared until its kind returns. `storybook/heldStories.json` lists
 * them one story id at a time, each with the held plugin and the reason; `deno task
 * storybook:pictures` leaves them out (`--held` brings them back), prints how many it skipped, and
 * refuses to run when an entry names a story the build no longer has. A test fails when a listed
 * plugin is no longer held, so a kind that returns to the alpha is compared again by force.
 */
import { ArgumentError, NotFoundError } from "../../packages/validation/errors.ts";
import { checkJson, list, object, text } from "../../packages/validation/module.ts";
import { isStoryId } from "./storyPages.ts";

const HELD = object({
  story: text({ min: 3, max: 240 }),
  plugin: text({ min: 2, max: 60 }),
  reason: text({ min: 20, max: 600 }),
});

/**
 * One held story: its whole id, the plugin that holds its kind back and why it is not compared.
 */
export interface HeldStory {
  readonly story: string;
  readonly plugin: string;
  readonly reason: string;
}

/**
 * The most entries the list may hold, so a runaway file is refused and not read slowly.
 */
export const MAX_HELD_STORIES = 5_000;

/**
 * Reads the list's text: each entry checked, each story a whole story id of a group and a name,
 * none named twice.
 */
export function readHeldStories(content: string): HeldStory[] {
  const result = checkJson(list(HELD, { max: MAX_HELD_STORIES }), content, "heldStories.json");
  if (!result.ok) {
    throw new ArgumentError({
      message: `heldStories.json is not readable: ${result.problem.path} ${result.problem.message}`,
    });
  }
  const entries = result.value;
  // A story named by prefix, or named twice, would hold back more or less than the list says.
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!isStoryId(entry.story) || !entry.story.includes("--")) {
      throw new ArgumentError({
        message: `heldStories.json names ${
          JSON.stringify(entry.story.slice(0, 80))
        }, which is not a whole story id`,
      });
    }
    if (seen.has(entry.story)) {
      throw new ArgumentError({
        message: `heldStories.json names ${entry.story} twice`,
      });
    }
    seen.add(entry.story);
  }
  return entries;
}

/**
 * The story ids a run opens: all of `ids`, or without the held ones unless `includeHeld` asks for
 * them, in their order. The one helper for the normal and the forced-colors stories alike.
 */
export function unheldIds(
  ids: readonly string[],
  held: readonly HeldStory[],
  includeHeld: boolean,
): string[] {
  if (includeHeld) return [...ids];
  const skipped = new Set(held.map((entry) => entry.story));
  return ids.filter((id) => !skipped.has(id));
}

/**
 * The entries that name a story the build does not have: a story renamed or removed leaves its
 * entry behind, and a list that no longer says what it skips is refused.
 */
export function staleHeld(held: readonly HeldStory[], buildIds: readonly string[]): HeldStory[] {
  const known = new Set(buildIds);
  return held.filter((entry) => !known.has(entry.story));
}

/**
 * The line that says what a run left out: how many stories and which plugins hold them.
 */
export function heldLine(skipped: number, held: readonly HeldStory[]): string | undefined {
  if (skipped === 0) return undefined;
  const plugins = [...new Set(held.map((entry) => entry.plugin))].sort().join(", ");
  return `${skipped} held stories left out (${plugins}); run with --held to compare them too`;
}

/**
 * Leaves out the stories of kinds the alpha holds back unless `includeHeld` (`--held`) asks for
 * them. `all` is every story id of the build and `named` the ones the run's filters name; `content`
 * is the list's text, given by the caller so the check reads no file itself. An entry that names a
 * story the build lacks, or a selection that is held in full, is refused by name.
 */
export function leaveOutHeld(
  all: readonly string[],
  named: readonly string[],
  includeHeld: boolean,
  content: string,
): { held: HeldStory[]; selected: string[]; skipped: number } {
  const held = readHeldStories(content);
  const stale = staleHeld(held, all);
  if (stale.length > 0) {
    throw new NotFoundError({
      message: `heldStories.json names ${stale.length} stories the build lacks, such as ${
        stale[0]?.story
      }`,
    });
  }
  const selected = unheldIds(named, held, includeHeld);
  if (selected.length === 0) {
    throw new NotFoundError({
      message: "every story the filters name is held back; run with --held to compare them",
    });
  }
  return { held, selected, skipped: named.length - selected.length };
}
