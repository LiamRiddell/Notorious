/**
 * @module
 * The one table of the app's kind views, keyed by kind. The kinds the shared packages show are
 * listed here, each typed over its kind's name; a kind a plugin package owns joins when the page
 * is composed (`joinBlockViews`, ADR-0364 addendum), into the same `Map`, before the first draw. A
 * name from outside (a patch, the page bridge) is looked up through the `Map`, so `__proto__` or
 * a look-alike letter finds nothing and gets the fallback card. The composers (the card layer, the
 * board screen, the shortcuts) read kinds only here.
 */
import { BLOCK_KINDS, blockDefinition, type BlockKind, indexByKind } from "@notorious/model/blocks";
import { BOARD_LINK_VIEW } from "./boardLink/view.ts";
import { LINK_CARD_VIEW } from "./linkCard/view.ts";
import { NOTE_VIEW } from "./note/view.ts";
import type { BlockKindView } from "./shared/contract.ts";
import { viewRowProblem } from "./interactionModel.ts";
import { TEXT_VIEW } from "./text/view.ts";
import { PAGE_PLUGINS } from "../pagePlugins.ts";
import { placeholderViewOf } from "../placeholderView.ts";

/**
 * The views of the kinds the shared packages show, by kind.
 */
export const BLOCK_VIEWS = Object.freeze({
  note: NOTE_VIEW,
  boardLink: BOARD_LINK_VIEW,
  textBlock: TEXT_VIEW,
  linkCard: LINK_CARD_VIEW,
}) satisfies { readonly [K in BlockKind]?: BlockKindView<K> };

/**
 * The kind a view is filed under: its own when it holds its own kind's definition.
 */
function filedKind(view: BlockKindView): string {
  return view.definition.kind === view.kind ? view.kind : `${view.kind} with another definition`;
}

/**
 * The views by kind name, for names from outside, each filed under its own kind and holding its
 * own kind's definition: the shared ones, then each one a plugin package handed in.
 */
const VIEWS_BY_KIND = new Map<string, BlockKindView>(
  indexByKind<BlockKindView>(BLOCK_VIEWS, filedKind, "block views", false),
);

/**
 * The views in the protocol's order of kinds, made again only when a view joins.
 */
let viewsInKindOrder: readonly BlockKindView[] = listInOrder();

/**
 * The listeners told when a view joins.
 */
const JOINED = new Set<() => void>();

/**
 * Every view in the protocol's order of kinds.
 */
function listInOrder(): readonly BlockKindView[] {
  return Object.freeze(BLOCK_KINDS.flatMap((kind) => VIEWS_BY_KIND.get(kind) ?? []));
}

/**
 * Every view in the protocol's order of kinds: the order of the tool rail and the board menu. The
 * same array until a plugin package's view joins, so a reader that compares it builds nothing new.
 */
export function viewsInOrder(): readonly BlockKindView[] {
  return viewsInKindOrder;
}

/**
 * Joins the views a plugin package hands in, once, when the page is composed, and tells the
 * readers made from the views (the rail's slots, the key map) to make theirs again. A view of a
 * kind the protocol does not list, one holding another kind's definition or one that is not the
 * model's, one that edits or acts other than its kind's interaction row declares (ADR-0417), and
 * one of a kind already shown by another view, is refused, and its kind is in the answer; the same
 * view handed in again changes nothing.
 */
export function joinBlockViews(views: readonly BlockKindView[]): string[] {
  const refused: string[] = [];
  let joined = false;
  for (const view of views) {
    const known = VIEWS_BY_KIND.get(view.kind);
    if (known === view) continue;
    const disagrees = viewRowProblem(view) !== null;
    if (known !== undefined || blockDefinition(view.kind) !== view.definition || disagrees) {
      refused.push(String(view.kind));
      continue;
    }
    VIEWS_BY_KIND.set(view.kind, view);
    joined = true;
  }
  if (!joined) return refused;
  viewsInKindOrder = listInOrder();
  for (const listener of [...JOINED]) listener();
  return refused;
}

/**
 * Calls `listener` each time a plugin package's view joins; answers how to stop.
 */
export function onViewsJoined(listener: () => void): () => void {
  JOINED.add(listener);
  return () => {
    JOINED.delete(listener);
  };
}

/**
 * A kind's view, or undefined for anything that is not a kind's name. While the kind's plugin is
 * off the view is its placeholder (#1561): the placeholder card, nothing to edit and no rows of its
 * own, so every reader (the cards, the instances, the edits) treats the block as read only. A kind
 * whose plugin package the page was not composed with is its placeholder too.
 */
export function viewOf(kind: unknown): BlockKindView | undefined {
  const view = typeof kind === "string" ? VIEWS_BY_KIND.get(kind) : undefined;
  if (view === undefined) {
    const definition = blockDefinition(kind);
    return definition === undefined ? undefined : placeholderViewOf(definition);
  }
  // A kind whose plugin is off or below the vault's floor (ADR-0408 §2) is its placeholder.
  if (PAGE_PLUGINS.isKindEnabled(view.kind) && !PAGE_PLUGINS.isKindOutdated(view.kind)) {
    return view;
  }
  return placeholderViewOf(view.definition);
}

/**
 * Loads every kind's editor that is loaded on first use (#95, ADR-0122), for the board to call
 * once it is idle, so the first edit of each kind draws at once. Never rejects: an editor whose
 * import is refused loads again on its first edit.
 */
export async function preloadEditors(): Promise<void> {
  await Promise.all(viewsInOrder().map((view) => view.editing?.preload?.()));
}
