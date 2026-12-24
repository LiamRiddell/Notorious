/**
 * @module
 * The tags a scenario can carry (#4159). These are the only ones: a tag that means nothing to the
 * runner is how a scenario ends up passed over.
 */

/**
 * The start of the tag of a scenario whose feature is held back from release, before the
 * feature's id.
 */
const HELD_TAG = "@held:";

/**
 * The tag of a scenario about what a person sees or does in the window.
 */
export const WINDOW_TAG = "@window";

/**
 * The tag of a window scenario that must hold in the light and in the dark theme.
 */
export const BOTH_THEMES_TAG = "@both-themes";

/**
 * Why `tag`, with its `@`, is not one the runner honors, or null when it is.
 * `@held:<feature id>` needs the developer switch, which the runner does not turn yet (#4187).
 */
export function tagRefusalOf(tag: string): string | null {
  if (tag === WINDOW_TAG || tag === BOTH_THEMES_TAG) return null;
  if (tag.startsWith(HELD_TAG) && tag.length > HELD_TAG.length) {
    return `is tagged ${tag}, which the runner cannot run yet (#4187)`;
  }
  return `is tagged ${tag}, and the only tags are ${WINDOW_TAG}, ${BOTH_THEMES_TAG} and ` +
    `${HELD_TAG}<feature id>`;
}
