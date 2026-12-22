/**
 * @module
 * Filter, for a selection of two or more kinds (#56): one row per kind with how many of it the
 * selection holds ("Stickies 12"), each running `board.selection.filter` to keep only that kind,
 * as the reference whiteboard's Filter does. The same rows open from the context toolbar's Filter
 * cell, which sits first on the bar, and from the selection's menu. The names are the plurals each
 * kind's definition gives, "Lines" for connectors. Filtering changes only the selection, never the
 * board, so it is no undo step. Tags add a row each (#231, ADR-0123), "Tagged Risk 3", for every
 * tag some but not all of the selected blocks carry, keeping the blocks carrying it.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected blocks and lines"] --> COUNTS["countKinds: a count per kind"]
 *   COUNTS -->|"two or more kinds"| ROWS["Rows: Stickies 12, Notes 3"]
 *   ROWS --> BAR["Toolbar: Filter cell"] & MENU["Menu: Filter submenu"]
 *   ROWS -->|"pressed"| RUN["board.selection.filter { kind }"]
 * ```
 */
import {
  CONNECTOR_KIND,
  countKinds,
  FILTER_KINDS,
  type KindCount,
  pluralOf,
} from "@notorious/commands";
import { translate } from "../language.ts";
import type { ComposedSection } from "./selectionToolbar.ts";
import type { MenuRow, SceneBlock, ToolbarControl } from "./shared/contract.ts";
import { SECTION_ORDER } from "./shared/sections.ts";
import { worded } from "./shared/worded.ts";

/**
 * The toolbar section's and the menu row's id.
 */
export const FILTER_ID = "filter";

/**
 * Whether a kind is one a selection can be filtered down to.
 */
function filterable(kind: string): boolean {
  return FILTER_KINDS.some((listed) => listed === kind);
}

/**
 * A row's words: the kind's plural with a capital and the count, "Stickies 12".
 */
export function filterLabel(kind: string, count: number): string {
  const plural = pluralOf(kind);
  return translate("bar.kindCount", {
    kind: `${plural.charAt(0).toUpperCase()}${plural.slice(1)}`,
    count,
  });
}

/**
 * How many of each kind the selected blocks and `connectors` selected lines are.
 */
export function selectionKinds(blocks: readonly SceneBlock[], connectors = 0): KindCount[] {
  const kinds = blocks.map((block) => block.kind);
  for (let at = 0; at < connectors; at++) kinds.push(CONNECTOR_KIND);
  return countKinds(kinds);
}

/**
 * How many of the selected blocks carry one tag.
 */
export interface TagCount {
  readonly id: string;
  readonly name: string;
  readonly count: number;
}

/**
 * Each tag some but not all of the selected blocks carry, with how many carry it, in the board's
 * order: the tags Filter can keep (#231).
 */
export function selectionTags(blocks: readonly SceneBlock[]): TagCount[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const block of blocks) {
    // Most blocks carry no tags; they cost one check each.
    const chips = block.chips;
    if (chips === undefined) continue;
    for (const chip of chips) {
      const known = counts.get(chip.id);
      counts.set(chip.id, { name: chip.name, count: (known?.count ?? 0) + 1 });
    }
  }
  return [...counts].filter(([, entry]) => entry.count < blocks.length)
    .map(([id, entry]) => ({ id, name: entry.name, count: entry.count }));
}

/**
 * The rows Filter opens for `counts`, one per kind it can keep when there are two or more kinds,
 * then one per tag of `tags`; none when there is nothing to filter.
 */
export function filterRows(
  counts: readonly KindCount[],
  tags: readonly TagCount[] = [],
): readonly MenuRow[] {
  const kinds = counts.length < 2
    ? []
    : counts.filter((entry) => filterable(entry.kind)).map((entry): MenuRow => ({
      id: `${FILTER_ID}-${entry.kind}`,
      label: filterLabel(entry.kind, entry.count),
      does: { command: "board.selection.filter", input: { kind: entry.kind } },
    }));
  const tagged = tags.map((entry): MenuRow => ({
    id: `${FILTER_ID}-tag-${entry.id}`,
    label: translate("bar.taggedCount", { name: entry.name, count: entry.count }),
    icon: "tag",
    does: { command: "board.selection.filter", input: { tag: entry.id } },
  }));
  return [...kinds, ...tagged];
}

/**
 * The selection menu's Filter submenu for `counts` and `tags`, or null when it has no rows.
 */
export function filterMenuRow(
  counts: readonly KindCount[],
  tags: readonly TagCount[] = [],
): MenuRow | null {
  const items = filterRows(counts, tags);
  return items.length === 0
    ? null
    : { id: FILTER_ID, label: translate("bar.filter"), icon: "filter", does: { items } };
}

/**
 * The Filter cell's control: a menu named Filter. Its rows are made for each selection from what
 * it holds, so it declares no choices of its own.
 */
const FILTER_CONTROL: ToolbarControl = worded<ToolbarControl>("bar.filter", {
  id: FILTER_ID,
  kind: "menu",
  icon: "filter",
  action: Object.freeze({ choices: Object.freeze([]) }),
  state: () => undefined,
  enabled: () => true,
});

/**
 * The toolbar's Filter section for `counts` and `tags`, first on the bar, or null when it has no
 * rows.
 */
export function filterSection(
  counts: readonly KindCount[],
  tags: readonly TagCount[] = [],
): ComposedSection | null {
  const items = filterRows(counts, tags);
  if (items.length === 0) return null;
  return {
    id: FILTER_ID,
    order: SECTION_ORDER.filter,
    priority: 30,
    group: FILTER_ID,
    controls: [{ control: FILTER_CONTROL, state: undefined, enabled: true, does: { items } }],
  };
}
