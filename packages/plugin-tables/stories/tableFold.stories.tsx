/**
 * @module
 * A table that folds (#1507, ADR-0189), run in both themes: collapsed it is the kit's folded
 * header with its title and its row count, and a press on the chevron opens it; untitled it is
 * named from its first cell; another writer's change marks it with the activity dot; resting on
 * it peeks at the rows; collapsing it mid-edit keeps what was typed; renaming it draws it open;
 * and far out the scene draws it as a tile. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  foldedTableDotFromAnotherWriter,
  foldedTableDrawnFarOut,
  foldedTableNamedFromItsFirstCell,
  foldedTablePeeks,
  foldedTableRenamed,
  foldedWhileACellIsEdited,
  tableFoldsToItsHeader,
} from "../../../storybook/harness/tableFoldPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/TableFold",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A folded table is its header with its title and row count; the chevron opens it.
 */
export const FoldsToItsHeader: Story<BoardStoryArgs> = {
  name: "A table folds to its header",
  play: tableFoldsToItsHeader,
};

/**
 * Untitled, a folded table is named from its first cell; with none, the kit's placeholder.
 */
export const NamedFromItsFirstCell: Story<BoardStoryArgs> = {
  name: "A folded table is named from its first cell",
  play: foldedTableNamedFromItsFirstCell,
};

/**
 * Another writer's change shows the dot until the person looks at the table.
 */
export const DotFromAnotherWriter: Story<BoardStoryArgs> = {
  name: "Another writer's change marks a folded table",
  play: foldedTableDotFromAnotherWriter,
};

/**
 * Resting on the header shows the rows, read only.
 */
export const Peeks: Story<BoardStoryArgs> = {
  name: "A folded table peeks at its rows",
  play: foldedTablePeeks,
};

/**
 * Collapsed by someone else mid-edit, the cell's text is kept and its editor closes.
 */
export const FoldedMidEdit: Story<BoardStoryArgs> = {
  name: "Folded while a cell is edited",
  play: foldedWhileACellIsEdited,
};

/**
 * Renaming a folded table draws it open, then folds it again.
 */
export const Renamed: Story<BoardStoryArgs> = {
  name: "A folded table is renamed open",
  play: foldedTableRenamed,
};

/**
 * Far out, the scene draws a folded table as a tile as tall as its header.
 */
export const DrawnFarOut: Story<BoardStoryArgs> = {
  name: "A folded table drawn far out",
  play: foldedTableDrawnFarOut,
};
