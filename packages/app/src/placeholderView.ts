/**
 * @module
 * The view a kind's blocks are drawn and handled by while the kind's plugin is off (#1561,
 * ADR-0357): the kind's own definition, so the block keeps its place, size and layer, with the
 * placeholder card, no editor, no add tool, no ways to make it, no toolbar sections and no rows of
 * its own. The block can be selected, moved and deleted as a whole, and nothing on the page opens
 * an edit of it, so its stored fields are left as they are.
 *
 * A block of a kind this build does not know (a later version's, #1570) is drawn by the same
 * placeholder: the core hands it over as a plain card marked `foreign`, and `viewOfBlock` answers
 * the placeholder for it whatever the plugins say.
 *
 * One placeholder view is made for each kind and kept, so a lookup per card per draw costs a
 * `Map` read; `registry.ts` hands it out in place of the kind's view while the page's plugin host
 * says the kind is hidden, and for a kind a plugin package owns when the page was composed
 * without that package.
 */
import { memo } from "react";
import type { BlockDefinition } from "@notorious/model/blocks";
import type { BlockKindView, CardPresentation } from "./blocks/shared/contract.ts";
import { plainInstance } from "./blocks/shared/plainInstance.ts";
import { isForeignBlock } from "./blocks/shared/foreignBlock.ts";
import { PlaceholderCard } from "./placeholderCard.tsx";

/**
 * The placeholder card as the card layer draws it: at the block's stored size, never measured.
 */
const PLACEHOLDER_CARD: CardPresentation = Object.freeze({
  Body: memo(PlaceholderCard),
  offsetTop: 0,
  measuresHeight: false,
});

/**
 * The placeholder views made so far, by kind.
 */
const PLACEHOLDERS = new Map<string, BlockKindView>();

/**
 * The placeholder view of `definition`'s kind, made once: the same view for a kind whose plugin is
 * off and for one whose plugin package the page was not composed with (ADR-0364 addendum).
 */
export function placeholderViewOf(definition: BlockDefinition): BlockKindView {
  const kept = PLACEHOLDERS.get(definition.kind);
  if (kept !== undefined) return kept;
  const placeholder: BlockKindView = Object.freeze({
    kind: definition.kind,
    definition,
    tool: null,
    card: PLACEHOLDER_CARD,
    editing: null,
    opens: null,
    makes: Object.freeze([]),
    toolbar: Object.freeze([]),
    mount: () => plainInstance([]),
  });
  PLACEHOLDERS.set(definition.kind, placeholder);
  return placeholder;
}

/**
 * Whether `view` is a placeholder this module made.
 */
export function isPlaceholderView(view: BlockKindView | undefined): boolean {
  return view !== undefined && PLACEHOLDERS.get(view.kind) === view;
}

/**
 * The view `block` is drawn and handled by: its kind's, from `lookup`, unless the block is a
 * later version's, which is always its kind's placeholder, whatever the plugins say.
 */
export function viewOfBlock(
  lookup: (kind: unknown) => BlockKindView | undefined,
  block: { readonly kind: unknown } | undefined,
): BlockKindView | undefined {
  const view = lookup(block?.kind);
  return view !== undefined && isForeignBlock(block) ? placeholderViewOf(view.definition) : view;
}
