/**
 * @module
 * The instance a kind mounts when it needs no state of its own: its rows and toolbar sections
 * fixed when it mounts, and edit hooks that do nothing. Today's three kinds use it; a kind with
 * its own toolbar panel or style controls writes its own instance against the same contract.
 */
import { appTranslator, translate } from "../../language.ts";
import type { KindInstance, MenuRow, ToolbarSection } from "./contract.ts";

/**
 * No toolbar sections.
 */
const NO_SECTIONS: readonly ToolbarSection[] = Object.freeze([]);

/**
 * An instance with fixed rows and toolbar sections, the same arrays for as long as it is mounted.
 */
export function plainInstance(
  rows: readonly MenuRow[],
  sections: readonly ToolbarSection[] = NO_SECTIONS,
): KindInstance {
  const frozenRows = Object.freeze([...rows]);
  const frozenSections = Object.freeze([...sections]);
  return {
    changed: () => {},
    toolbarSections: () => frozenSections,
    menuRows: () => frozenRows,
    editStart: () => {},
    editEnd: () => {},
    unmount: () => {},
  };
}

/**
 * Menu rows kept as one array until the selection changes (`renew`) or the words change, with the
 * language or the messages that arrive after it, so the menu draws again only then. When `same`
 * says the rows read now are the ones kept, the kept array stays.
 */
export function keptRows(
  read: () => readonly MenuRow[],
  same: (first: readonly MenuRow[], second: readonly MenuRow[]) => boolean = () => false,
): { readonly rows: () => readonly MenuRow[]; readonly renew: () => void } {
  let words = appTranslator.current;
  let kept = read();
  const renew = () => {
    words = appTranslator.current;
    const next = read();
    if (!same(kept, next)) kept = next;
  };
  return {
    rows: () => {
      if (words !== appTranslator.current) renew();
      return kept;
    },
    renew,
  };
}

/**
 * The menu row that opens an edit of the block the menu is for, as Enter does.
 */
export function editRow(request: MenuRow["does"]): MenuRow {
  return {
    id: "edit",
    label: translate("blockMenu.edit"),
    icon: "pencil",
    kbd: "Enter",
    does: request,
  };
}
