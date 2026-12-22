/**
 * @module
 * Tables (#1250, ADR-0331), in both themes: the rail's Table slot adds a table of three columns
 * and three rows that is named by typing, and an agent's sort, groups and filter show the same to
 * everyone, then the rows as cards. Its cells are edited where they sit with the keyboard (#1409):
 * typed into, moved between, refused by name and offered back, edited far out, and offered back
 * when someone removes the row. Its toolbar (#1410) sorts, filters, groups and lays it out, by
 * pointer and by keyboard alone; a press on a column's name opens its Column menu, and its Row
 * menu inserts, moves and removes rows; its popovers follow what others change while they are
 * open; and a locked table offers Unlock alone. A row's files (#1411) are attached from its
 * Files popover and its Row menu, moved by keyboard and by drag, downloaded and made its cover,
 * dropped on a row from another app, and its cover drawn at every zoom. A row is opened from its
 * card in the cards layout (#1428): held, moved between, edited field by field in place, and its
 * Files and cover reached. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  tableAddedFromTheRail,
  tableShownAsItsViewSays,
} from "../../../storybook/harness/tablePlays.ts";
import {
  tableCellEditedFarOut,
  tableCellRefusedAndOfferedBack,
  tableCellRowRemovedMidEdit,
  tableCellsTypedWithTheKeyboard,
} from "../../../storybook/harness/tableCellPlays.ts";
import {
  lockedTableOffersUnlock,
  tableColumnAndRowMenus,
  tablePopoversFollowOthers,
  tableShownFromItsToolbar,
  tableToolbarByKeyboard,
} from "../../../storybook/harness/tableToolbarPlays.ts";
import {
  tableCardFilesAndCover,
  tableRowEditedInPlace,
  tableRowHeldFromItsCard,
} from "../../../storybook/harness/tableCardPlays.ts";
import {
  tableCoversAtEveryZoom,
  tableFilesAttachedAndOrdered,
  tableFilesDroppedOnARow,
} from "../../../storybook/harness/tableFilePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the rail, the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Table",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1, rail: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The Table slot, a click on the board, and a name typed.
 */
export const AddedFromTheRail: Story<BoardStoryArgs> = {
  name: "Added from the rail",
  play: tableAddedFromTheRail,
};

/**
 * An agent's sort, groups and filter, then the rows as cards.
 */
export const ShownAsItsViewSays: Story<BoardStoryArgs> = {
  name: "Shown as its view says",
  play: tableShownAsItsViewSays,
};

/**
 * A cell selected, moved with the arrows, typed into and picked from its choices; one undo each.
 */
export const CellsTypedWithTheKeyboard: Story<BoardStoryArgs> = {
  name: "Cells typed with the keyboard",
  play: tableCellsTypedWithTheKeyboard,
};

/**
 * Text Weight cannot hold refused naming Weight, and Edit again with the text kept.
 */
export const CellRefusedAndOfferedBack: Story<BoardStoryArgs> = {
  name: "Cell refused and offered back",
  play: tableCellRefusedAndOfferedBack,
};

/**
 * A cell's editor kept where it sits with the board far out; opened again there, the zoom to read
 * brings it into view clear of the tool rail (#1595).
 */
export const CellEditedFarOut: Story<BoardStoryArgs> = {
  name: "Cell edited far out",
  play: tableCellEditedFarOut,
};

/**
 * Someone removes the row being typed in: the text offered back.
 */
export const CellRowRemovedMidEdit: Story<BoardStoryArgs> = {
  name: "Cell row removed mid-edit",
  play: tableCellRowRemovedMidEdit,
};

/**
 * Sort, Group, Filter and Layout from the toolbar's popovers; one undo step each.
 */
export const ShownFromItsToolbar: Story<BoardStoryArgs> = {
  name: "Shown from its toolbar",
  play: tableShownFromItsToolbar,
};

/**
 * Ctrl+Enter, the arrows and Enter: Sort and Filter set with the keyboard alone.
 */
export const ToolbarByKeyboard: Story<BoardStoryArgs> = {
  name: "Toolbar by keyboard",
  play: tableToolbarByKeyboard,
};

/**
 * A press on a column's name opens its Column menu; the Row menu inserts and removes rows.
 */
export const ColumnAndRowMenus: Story<BoardStoryArgs> = {
  name: "Column and row menus",
  play: tableColumnAndRowMenus,
};

/**
 * An agent's sort and someone's removed column show in the open popovers; a wrong value refused.
 */
export const PopoversFollowOthers: Story<BoardStoryArgs> = {
  name: "Popovers follow others",
  play: tablePopoversFollowOthers,
};

/**
 * A table locked in place offers Unlock alone.
 */
export const LockedOffersUnlock: Story<BoardStoryArgs> = {
  name: "Locked offers Unlock",
  play: lockedTableOffersUnlock,
};

/**
 * Attach files, one undo step, files moved by keyboard and by drag, the cover chosen, a download.
 */
export const FilesAttachedAndOrdered: Story<BoardStoryArgs> = {
  name: "Files attached and ordered",
  play: tableFilesAttachedAndOrdered,
};

/**
 * Files dropped on a row: the row outlined, a picture attached, a Word file and a full drive said.
 */
export const FilesDroppedOnARow: Story<BoardStoryArgs> = {
  name: "Files dropped on a row",
  play: tableFilesDroppedOnARow,
};

/**
 * Covers close up, at the middle level and far out; one not in this vault yet says so.
 */
export const CoversAtEveryZoom: Story<BoardStoryArgs> = {
  name: "Covers at every zoom",
  play: tableCoversAtEveryZoom,
};

/**
 * A click on a card holds its row and the field pressed; the card is outlined, and Row and Files
 * are offered; Tab moves between cards.
 */
export const RowHeldFromItsCard: Story<BoardStoryArgs> = {
  name: "Row held from its card",
  play: tableRowHeldFromItsCard,
};

/**
 * Enter opens a field of a card and Tab walks the row's fields, one undo step each; a date it
 * cannot hold is refused naming Due; the column past the card's fields opens under it.
 */
export const RowEditedInPlace: Story<BoardStoryArgs> = {
  name: "Row edited in place",
  play: tableRowEditedInPlace,
};

/**
 * The Files popover opens from a held card; a picture attached and made the cover is drawn on it.
 */
export const CardFilesAndCover: Story<BoardStoryArgs> = {
  name: "Card files and cover",
  play: tableCardFilesAndCover,
};
