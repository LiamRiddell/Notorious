/**
 * @module
 * Which rows of a target table hold in one story and theme, apart from the runner so a story's
 * play can use it in the browser.
 */
import type { StoryTheme } from "../configuration/theme.ts";
import type { TargetFile, TargetRow } from "./targets.ts";

/**
 * The rows that hold in `story` and `theme`: those naming no story or this one, and no theme or
 * this one.
 */
export function rowsFor(file: TargetFile, story: string, theme: StoryTheme): TargetRow[] {
  return file.rows.filter((row) =>
    (row.story === undefined || row.story === story) &&
    (row.theme === undefined || row.theme === theme)
  );
}
