/**
 * @module
 * What Home does with the intent the navigation panel, the crumbs and the keys leave for it
 * (ADR-0278, ADR-0565), with no screen in it. The intent comes from another part of the window, so
 * every field is checked here: a project that is gone shows nothing, a menu asked for a board's id
 * or at a point that is not on screen does not open, Recently deleted shows only while something
 * is kept to restore, and Export vault only where the app can export.
 */
import type { HomeIntent } from "./navStore.ts";
import type { TreeEntry } from "./types.ts";

/**
 * What Home does for one intent.
 */
export interface HomeIntentPlan {
  /**
   * The project whose page to show, by id; absent leaves the page as it is.
   */
  readonly project?: string;
  /**
   * Whether to open the New project dialog.
   */
  readonly newProject: boolean;
  /**
   * Whether to show Recently deleted.
   */
  readonly deleted: boolean;
  /**
   * Whether to open the Export vault dialog.
   */
  readonly exportVault: boolean;
  /**
   * The project whose menu to open, and where.
   */
  readonly menu?: {
    readonly entry: TreeEntry;
    readonly at: { readonly x: number; readonly y: number };
  };
}

/**
 * The most a menu point may be from the origin, in pixels, so a hostile number never reaches the
 * menu's placement.
 */
const MAX_POINT = 100_000;

/**
 * Whether `value` is a coordinate the menu can open at.
 */
function onScreen(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_POINT;
}

/**
 * The plan for `intent`, given the tree, how many removals are kept and whether the app can export.
 */
export function planHomeIntent(
  intent: HomeIntent,
  entries: readonly TreeEntry[],
  removed: number,
  canExport: boolean,
): HomeIntentPlan {
  const asked = typeof intent.project === "string"
    ? entries.find((entry) => entry.id === intent.project && entry.kind === "project")
    : undefined;
  const at = intent.menuAt;
  const menu = asked !== undefined && at !== undefined && onScreen(at.x) && onScreen(at.y)
    ? { entry: asked, at: { x: at.x, y: at.y } }
    : undefined;
  return {
    // A project that is gone is still passed on: Home falls back to the first, as a deleted one does.
    ...(intent.project === undefined ? {} : { project: intent.project }),
    newProject: intent.newProject === true,
    deleted: intent.deleted === true && removed > 0,
    exportVault: intent.exportVault === true && canExport,
    ...(menu === undefined ? {} : { menu }),
  };
}
