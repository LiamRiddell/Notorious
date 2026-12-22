/**
 * @module
 * The slash menu (#489, ADR-0262), run in both themes on a board of a sticky, a text block, a
 * note and a frame: `/` alone on a line of an open sticky shows the kinds it can become, letters
 * narrow them and Enter turns the block (one change, one undo step), Escape closes the menu and leaves the
 * slash, and a slash after a sum in a note stays a division. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  slashEnterTurnsTheBlock,
  slashEscapeKeepsTheText,
  slashIsDivisionInANote,
  slashOpensTheMenu,
} from "../../../storybook/harness/slashMenuPlays.ts";

/**
 * The switch type board at 100%, where the slash menu opens over an edited sticky.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Slash menu",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "convertible", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The menu open under a slash typed alone on a line of a sticky: Text and Note.
 */
export const MenuOpen: Story<BoardStoryArgs> = {
  name: "Open under the slash",
  args: { focus: "convert-sticky" },
  play: slashOpensTheMenu,
};

/**
 * Narrowed to Note, Enter turns the sticky into a note, and one undo takes the conversion back.
 */
export const EnterTurnsTheBlock: Story<BoardStoryArgs> = {
  name: "Enter turns the block, one undo",
  args: { focus: "convert-sticky" },
  play: slashEnterTurnsTheBlock,
};

/**
 * Escape closes the menu and leaves the slash in the text.
 */
export const EscapeKeepsTheText: Story<BoardStoryArgs> = {
  name: "Escape keeps the slash",
  args: { focus: "convert-sticky" },
  play: slashEscapeKeepsTheText,
};

/**
 * A slash after a sum in a note is a division, and opens nothing.
 */
export const DivisionInANote: Story<BoardStoryArgs> = {
  name: "Division in a note",
  play: slashIsDivisionInANote,
};
