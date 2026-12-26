/**
 * @module
 * The tags a scenario can carry (#4159). These are the only ones: a tag that means nothing to the
 * runner is how a scenario ends up passed over.
 */
import { isFeatureUnreleased, isUnreleased } from "@notorious/plugins";

/**
 * The start of the tag of a scenario whose feature or plugin is held back from release, before its
 * id.
 */
export const HELD_TAG = "@held:";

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
 * `@held:<id>` has to name a feature (ADR-0421) or a whole plugin (ADR-0403) held back today, so a
 * misspelled id, or one that has been released since, is refused.
 */
export function tagRefusalOf(tag: string): string | null {
  if (tag === WINDOW_TAG || tag === BOTH_THEMES_TAG) return null;
  if (tag.startsWith(HELD_TAG) && tag.length > HELD_TAG.length) {
    const id = tag.slice(HELD_TAG.length);
    if (isFeatureUnreleased(id) || isUnreleased(id)) return null;
    return `is tagged ${tag}, and no feature held back in packages/plugins/src/featureTable.ts ` +
      `and no plugin held back in packages/plugins/src/pluginTable.ts has that id`;
  }
  return `is tagged ${tag}, and the only tags are ${WINDOW_TAG}, ${BOTH_THEMES_TAG} and ` +
    `${HELD_TAG}<feature or plugin id>`;
}
