/**
 * @module
 * What `composePage` takes of a plugin's window parts (agent chat step 2): the `windowLayers` and
 * `titleBarItems` it hands in. A value that is not a list, an entry that is not a component, and
 * entries past the most the window draws are left out, and each refusal goes to the log as a typed
 * error, so a bad registration never reaches the window or the title bar to throw there, where no
 * boundary holds it.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import type { PagePlugin } from "./pagePlugin.ts";

/**
 * The most layers one plugin may draw over the window.
 */
export const MAX_WINDOW_LAYERS = 8;

/**
 * The most buttons one plugin may add to the title bar.
 */
export const MAX_TITLE_BAR_ITEMS = 4;

/**
 * Whether `entry` can be drawn: a function or class, or a memo or forward ref object.
 */
function isComponent(entry: unknown): boolean {
  return typeof entry === "function" ||
    (typeof entry === "object" && entry !== null && "$$typeof" in entry);
}

/**
 * The components of `list` that can be drawn, at most `limit`, logging what was left out of
 * `what`; an empty list for a value that is not a list.
 */
function cleanList<Part>(
  plugin: string,
  what: string,
  list: readonly Part[] | undefined,
  limit: number,
): readonly Part[] | undefined {
  if (list === undefined) return undefined;
  if (!Array.isArray(list)) {
    logFailure(new ArgumentError({ message: `${plugin}: ${what} is not a list.`, part: "page" }));
    return [];
  }
  const drawable = list.filter(isComponent);
  if (drawable.length !== list.length) {
    logFailure(
      new ArgumentError({
        message: `${plugin}: ${what} holds an entry that is not a component.`,
        part: "page",
      }),
    );
  }
  if (drawable.length > limit) {
    logFailure(
      new ArgumentError({
        message: `${plugin}: ${what} holds more than ${limit} entries.`,
        part: "page",
      }),
    );
  }
  return drawable.slice(0, limit);
}

/**
 * `plugin` with its window layers and title bar buttons cleaned; the same plugin when it has
 * neither.
 */
export function cleanWindowParts(plugin: PagePlugin): PagePlugin {
  if (plugin.windowLayers === undefined && plugin.titleBarItems === undefined) return plugin;
  const layers = cleanList(plugin.plugin, "windowLayers", plugin.windowLayers, MAX_WINDOW_LAYERS);
  const items = cleanList(
    plugin.plugin,
    "titleBarItems",
    plugin.titleBarItems,
    MAX_TITLE_BAR_ITEMS,
  );
  return {
    ...plugin,
    ...(layers === undefined ? {} : { windowLayers: layers }),
    ...(items === undefined ? {} : { titleBarItems: items }),
  };
}
