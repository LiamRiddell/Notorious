/**
 * @module
 * The log of why a baseline picture changed (ADR-0560). A baseline is the picture the gate holds
 * the app to, so it changes only with a reason: `storybook/retakes.json` is an append-only list of
 * `{stories, reason, issue}`, and a picture file that differs from the base branch with no row
 * naming its story fails `storybook/tests/baselineRetakes.test.ts`. A row names each story by its
 * whole id (`app-screens--settings-about`), never by a prefix, so one row cannot cover a story it
 * did not look at, and only a row that is new against the base branch counts for a retake.
 */
import { checkJson, list, number, object, text } from "../../packages/validation/module.ts";
import { ArgumentError } from "../../packages/validation/errors.ts";
import { parsePictureName } from "./screenshotFiles.ts";
import { isStoryId } from "./storyPages.ts";

/**
 * One row of the log: the stories it names, why their pictures changed, and the issue that says so.
 */
const RETAKE = object({
  stories: list(text({ min: 1, max: 240 }), { min: 1, max: 1_000 }),
  reason: text({ min: 12, max: 600 }),
  issue: number({ min: 1, max: 1_000_000_000, whole: true }),
});

/**
 * One row of the log, as read.
 */
export interface Retake {
  readonly stories: readonly string[];
  readonly reason: string;
  readonly issue: number;
}

/**
 * The most rows the log may hold: more than a repository will ever need, so a runaway file is a
 * refusal and not a slow read.
 */
export const MAX_RETAKES = 20_000;

/**
 * Reads the log's text: a list of rows, each checked, each story a whole story id of a group and
 * a name (`kit-parts--button`).
 */
export function readRetakes(content: string): Retake[] {
  const result = checkJson(list(RETAKE, { max: MAX_RETAKES }), content, "retakes.json");
  if (!result.ok) {
    throw new ArgumentError({
      message: `retakes.json is not readable: ${result.problem.path} ${result.problem.message}`,
    });
  }
  const rows = result.value;
  for (const story of rows.flatMap((row) => row.stories)) {
    if (!isStoryId(story) || !story.includes("--")) {
      throw new ArgumentError({
        message: `retakes.json names ${
          JSON.stringify(story.slice(0, 80))
        }, which is not a whole story id`,
      });
    }
  }
  return rows;
}

/**
 * The rows of `current` that `base` does not hold: the rows this branch added. A row that is
 * edited counts as new, so an old row cannot be reworded to cover a later retake.
 */
export function newRetakes(base: readonly Retake[], current: readonly Retake[]): Retake[] {
  const known = new Set(base.map((row) => JSON.stringify(row)));
  return current.filter((row) => !known.has(JSON.stringify(row)));
}

/**
 * The pictures among `changed` (file names in the baselines folder, a name per added, changed or
 * deleted file) whose story no row of `added` names. A name that is not a picture's is left out:
 * it is not a baseline.
 */
export function unloggedRetakes(
  changed: readonly string[],
  added: readonly Retake[],
): string[] {
  const named = new Set(added.flatMap((row) => row.stories));
  return changed.filter((file) => {
    const picture = parsePictureName(file);
    return picture !== undefined && !named.has(picture.id);
  });
}
