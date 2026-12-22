/**
 * @module
 * The selection menu's Select similar submenu (#61, ADR-0217): with blocks of one kind selected,
 * "All stickies" selects every block of that kind in the first block's frame (or the board), and,
 * for a kind that takes a fill when the selected blocks share one board color, "All light yellow
 * stickies" those of that color only. Both run `board.selection.similar`; neither has a key, since
 * Ctrl+Alt is kept free for AltGr. A kind whose blocks match by more than their kind names its
 * own row (`similarWords`): a stamp's is its stamp (#1310, ADR-0330), "All thumbs up stamps".
 */
import { blockDefinition, colorLabel, isBoardColor } from "@notorious/model/blocks";
import { translate } from "./shared/worded.ts";
import type { BlockKindView, MenuRow, SceneBlock } from "./shared/contract.ts";
import { kindNoun } from "./shared/kindNoun.ts";
import { viewOf } from "./registry.ts";

/**
 * The Select similar row's id.
 */
export const SIMILAR_ID = "select-similar";

/**
 * The id of the submenu's row that matches on kind.
 */
export const SIMILAR_KIND_ID = "select-similar-kind";

/**
 * The id of the submenu's row that matches on kind and color.
 */
export const SIMILAR_COLOR_ID = "select-similar-color";

/**
 * The Select similar row for `blocks`, opening its submenu; null for a selection of several kinds
 * or a kind this build does not know.
 */
export function similarRow(blocks: readonly SceneBlock[]): MenuRow | null {
  const items = similarItems(blocks);
  if (items.length === 0) return null;
  return {
    id: SIMILAR_ID,
    label: translate("similar.title"),
    icon: "square-dashed-mouse-pointer",
    does: { items },
  };
}

/**
 * The submenu's rows: by kind, then by kind and color when the kind takes a fill and every
 * selected block shows the same board color. The row by kind takes its words from the kind's view
 * (`lookup`, the registry's unless a test gives one) when the view names its own.
 */
export function similarItems(
  blocks: readonly SceneBlock[],
  lookup: (kind: string) => Pick<BlockKindView, "similarWords"> | undefined = viewOf,
): MenuRow[] {
  const [first] = blocks;
  if (first === undefined || blocks.some((block) => block.kind !== first.kind)) return [];
  const definition = blockDefinition(first.kind);
  if (definition === undefined) return [];
  const plural = kindNoun(first.kind, "plural");
  const byKind: MenuRow = {
    id: SIMILAR_KIND_ID,
    label: lookup(first.kind)?.similarWords?.(blocks) ??
      translate("similar.kind", { kind: plural }),
    does: { command: "board.selection.similar", input: { by: ["kind"] } },
  };
  const fills = new Set(blocks.map((block) => fillOf(block, definition.style.fill?.default)));
  const [fill] = fills;
  if (fills.size !== 1 || fill === undefined || !isBoardColor(fill)) return [byKind];
  return [byKind, {
    id: SIMILAR_COLOR_ID,
    label: translate("similar.colorKind", {
      color: colorLabel(fill).toLowerCase(),
      kind: plural,
    }),
    does: { command: "board.selection.similar", input: { by: ["kind", "color"] } },
  }];
}

/**
 * A block's fill as drawn: the fill it sets, else `fallback`, its kind's default.
 */
function fillOf(block: SceneBlock, fallback: string | undefined): string | undefined {
  const set = block.style?.fill;
  return typeof set === "string" ? set : fallback;
}
