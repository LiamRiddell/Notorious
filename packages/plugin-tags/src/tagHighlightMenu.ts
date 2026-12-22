/**
 * @module
 * The main menu's Highlight tags (#987, ADR-0236), which the tags plugin adds to View after its
 * panels (ADR-0364): each of the board's tags as a checkbox, checked while it is highlighted, and
 * Clear highlight; each row runs `app.view.highlight_tags` with the tags it leaves picked. It reads
 * the board on screen from `SHOWN_HIGHLIGHT`, which the open board's part keeps.
 */
import { type EditMenuEntry, type MenuEntry, type MenuRun } from "@notorious/app/plugin";
import { translate } from "./tagsWords.ts";
import { SHOWN_HIGHLIGHT, type ShownHighlight } from "./tagHighlightShown.ts";

/**
 * The most tags Highlight tags lists, under the kit's limit of rows in one menu.
 */
export const HIGHLIGHT_ROWS = 90;

/**
 * Highlight tags for the board's tags and the ones picked, running `run` for each row.
 */
export function highlightMenu(shown: ShownHighlight, run: MenuRun): MenuEntry {
  // A board with no tags says so; otherwise each tag is a row, then Clear highlight.
  const picked = shown.picked.map((tag) => tag.id);
  const pick = (ids: readonly string[]) => run("app.view.highlight_tags", { tags: ids });
  const label = translate("mainMenu.highlightTags");
  if (shown.tags.length === 0) {
    return { label, items: [{ label: translate("mainMenu.noTags"), type: "label" }] };
  }
  const rows = shown.tags.slice(0, HIGHLIGHT_ROWS).map((tag): MenuEntry => {
    const on = picked.includes(tag.id);
    return {
      label: tag.name,
      checked: on,
      run: () => pick(on ? picked.filter((id) => id !== tag.id) : [...picked, tag.id]),
    };
  });
  return {
    label,
    items: [
      ...rows,
      { label: "", separator: true },
      {
        label: translate("mainMenu.clearHighlight"),
        disabled: picked.length === 0,
        run: () => pick([]),
      },
    ],
  };
}

/**
 * The tags plugin's row in the main menu's View, in the shape of Edit's rows.
 */
export const HIGHLIGHT_MENU: EditMenuEntry = Object.freeze({
  entry: (run: MenuRun) => highlightMenu(SHOWN_HIGHLIGHT.shown, run),
});
