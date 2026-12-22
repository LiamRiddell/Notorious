/**
 * @module
 * Select similar (#61, ADR-0217): every block like the selected ones, by kind, by kind and fill
 * color, inside the frame holding the first selected block (at any depth) or across the board for
 * a top-level block. A stamp's kind is its stamp (#1310, ADR-0330): a thumbs up finds the thumbs up
 * and not the hearts, so a vote is counted by Select similar. Locked and hidden blocks are left
 * out, connectors are never matched, and the view does not move. Like every selection command it reads the board and changes nothing.
 */
import { blockDefinition, type BlockStyle, NO_STYLE, readStyle } from "@notorious/model/blocks";
import { CommandError } from "./registry.ts";
import {
  CONNECTOR_KIND,
  type SelectionItem,
  type SelectionPlan,
  type SelectionSource,
} from "./selectionPlans.ts";

/**
 * What Select similar can match on: a block's kind, and its fill color for a kind that has one.
 */
export const SIMILAR_TRAITS = Object.freeze(["kind", "color"] as const);

/**
 * One trait Select similar matches on.
 */
export type SimilarTrait = (typeof SIMILAR_TRAITS)[number];

/**
 * What Select similar says with no block selected.
 */
export const NOTHING_TO_MATCH = "Select a block to find the blocks like it";

/**
 * A block's fill as it is drawn: the fill it sets, else its kind's default; undefined for a kind
 * that takes no fill.
 */
export function blockFill(
  kind: string,
  style: { readonly fill?: unknown } | undefined,
): string | undefined {
  const declared = blockDefinition(kind)?.style.fill;
  if (declared === undefined) return undefined;
  const set = style?.fill;
  return typeof set === "string" ? set : declared.default;
}

/**
 * What makes a block of its kind a different thing for Select similar (#1310): a stamp's stamp,
 * read through its kind's own definition as the board draws it; undefined for every other kind
 * and for a kind this process has no definition of.
 */
export function blockVariant(
  kind: string,
  style: BlockStyle | undefined,
): string | undefined {
  const definition = blockDefinition(kind);
  if (definition?.fields.stamp !== true) return undefined;
  // A stamp with none stored, or one a later build named, is its kind's default, as it is drawn.
  return readStyle(definition, style ?? NO_STYLE).stamp ?? definition.style.stamp?.default;
}

/**
 * The traits matched when the input names none: kind and color when every selected kind takes a
 * fill, else kind alone.
 */
export function defaultTraits(blocks: readonly SelectionItem[]): readonly SimilarTrait[] {
  const filled = blocks.length > 0 && blocks.every((block) => block.fill !== undefined);
  return filled ? ["kind", "color"] : ["kind"];
}

/**
 * `board.selection.similar`: the blocks matching every selected block's kind (and fill, with
 * `color`) inside the first selected block's frame, or the board for a top-level one. A
 * selection of connectors alone, or nothing, is refused naming it.
 */
export function planSimilar(
  source: SelectionSource,
  current: readonly string[],
  by?: readonly SimilarTrait[],
): SelectionPlan {
  const picked = current.flatMap((id) => {
    const item = source.item(id);
    return item === undefined || item.kind === CONNECTOR_KIND ? [] : [item];
  });
  const [first] = picked;
  if (first === undefined) throw new CommandError("invalid", NOTHING_TO_MATCH);
  const traits = new Set(by === undefined || by.length === 0 ? defaultTraits(picked) : by);
  const wanted = new Set(picked.map((item) => keyOf(item, traits)));
  const frame = first.place?.parent ?? null;
  const inside = frame === null ? null : new Set(source.descendantsOf(frame));
  const selection: string[] = [];
  for (const item of source.items()) {
    if (item.kind === CONNECTOR_KIND || item.locked || item.concealed) continue;
    if (inside !== null && !inside.has(item.id)) continue;
    if (wanted.has(keyOf(item, traits))) selection.push(item.id);
  }
  return { selection, dropped: [], note: null };
}

/**
 * What two blocks share when they match on `traits`: the kind with its variant (a stamp's stamp),
 * and the fill when color counts.
 */
function keyOf(item: SelectionItem, traits: ReadonlySet<SimilarTrait>): string {
  const kind = traits.has("kind") ? `${item.kind}/${item.variant ?? ""}` : "";
  const fill = traits.has("color") ? item.fill ?? "" : "";
  return `${kind}\u0000${fill}`;
}
