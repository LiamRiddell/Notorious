/**
 * @module
 * Joins the block kinds plugin packages own to the page (ADR-0364 addendum): each kind's drawing to
 * the canvas's table of drawings and its view to the app's table of views, once, when the page is
 * composed and before the first draw. A kind is checked whole before either half joins, so a kind
 * is drawn and shown by its plugin's part or by neither:
 *
 * - its plugin's manifest owns it (`pluginOfKind`), so no plugin hands in another's kind;
 * - its drawing and its view are of that kind, and its view holds the model's definition of it;
 * - no shared kind and no other plugin's part already draws or shows it;
 * - its toolbar sections agree with every section another kind declares by the same id;
 * - its add tool's key clashes with no command's and no other tool's.
 *
 * A refused kind is named in the answer and left to its placeholder, and the page goes on.
 */
import { ArgumentError, fallbackWhenExpected } from "@notorious/validation/errors";
import { blockDefinition } from "@notorious/model/blocks";
import { drawingOf, FALLBACK_DRAWING, joinBlockDrawings } from "@notorious/canvas";
import { pluginOfKind } from "@notorious/plugins";
import { joinBlockViews, viewsInOrder } from "../blocks/registry.ts";
import { registerSections } from "../blocks/toolbarRegistry.ts";
import { appKeyMap } from "../keyboard/appKeys.ts";
import { railSlots } from "../toolSlots.ts";
import type { BlockKindPart } from "./blockKindPart.ts";
import type { PagePlugin } from "./pagePlugin.ts";

/**
 * Whether the page already draws or shows `kind` by a part of its own: a shared kind, or one a
 * plugin package handed in before.
 */
function alreadyShown(kind: string): boolean {
  return drawingOf(kind) !== FALLBACK_DRAWING || viewsInOrder().some((view) => view.kind === kind);
}

/**
 * Whether the page already shows `kind` by a part of its own, whatever its plugin's switch says.
 */
function viewJoined(part: BlockKindPart): boolean {
  return viewsInOrder().some((view) => view === part.view);
}

/**
 * Whether `part` is a whole kind of `plugin`'s: its manifest owns the kind, both halves are of it,
 * and the view holds the model's definition.
 */
function ownedWhole(plugin: PagePlugin, part: BlockKindPart): boolean {
  return pluginOfKind(part.kind) === plugin.plugin && part.drawing.kind === part.kind &&
    part.view.kind === part.kind && blockDefinition(part.kind) === part.view.definition;
}

/**
 * Whether `part`'s toolbar sections and its tool's key fit beside every kind already shown: a
 * section declared differently, or a key that clashes, throws while checking, and the kind is
 * refused rather than the page failing to load.
 */
function fitsBeside(part: BlockKindPart): boolean {
  const views = [...viewsInOrder(), part.view];
  try {
    registerSections(views);
    appKeyMap(railSlots(views));
    return true;
  } catch (error) {
    // A section or a key that does not fit is a refusal by name; anything else is thrown on.
    return fallbackWhenExpected(error, false, ArgumentError);
  }
}

/**
 * Joins the block kinds of `plugins`, each checked whole, and answers the kinds refused. A part
 * handed in again, by the same plugin, changes nothing.
 */
export function joinBlockKinds(plugins: readonly PagePlugin[]): string[] {
  const refused: string[] = [];
  for (const plugin of plugins) {
    for (const part of plugin.blockKinds ?? []) {
      if (viewJoined(part) && drawingOf(part.kind) === part.drawing) continue;
      if (!ownedWhole(plugin, part) || alreadyShown(part.kind) || !fitsBeside(part)) {
        refused.push(String(part.kind));
        continue;
      }
      // Both halves are new and of the kind, so neither join refuses it.
      refused.push(...joinBlockDrawings([part.drawing]), ...joinBlockViews([part.view]));
    }
  }
  return refused;
}
