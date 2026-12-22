/**
 * @module
 * The font choice (#125), run in both themes on the fonts board: the Font dropdown with every
 * typeface drawn in its own face, its search box and arrow keys, a serif picked, loaded again and
 * undone, a sticky's Aa switch, and a sticky in every face of the closed list in Latin and
 * Cyrillic. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  fontDropdownListsEveryFace,
  fontSearchNarrowsAndArrowsMove,
  pickSerifReloadAndUndo,
  stickyAaSwitchesHandwritten,
} from "../../../storybook/harness/fontPlays.ts";
import {
  noteProseDrawsInItsFace,
  noteWithoutAFaceIsAsBefore,
} from "../../../storybook/harness/noteFacePlays.ts";

/**
 * The fonts board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Fonts",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "fonts", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every typeface of the list in the Font dropdown, each name in its own face.
 */
export const Dropdown: Story<BoardStoryArgs> = {
  name: "Font dropdown",
  play: fontDropdownListsEveryFace,
};

/**
 * "hand" typed in the search box narrows the list to two faces; the Down arrow moves into it.
 */
export const Search: Story<BoardStoryArgs> = {
  name: "Search and arrow keys",
  play: fontSearchNarrowsAndArrowsMove,
};

/**
 * A serif picked for a note, the board loaded again, and the change undone.
 */
export const PickSerif: Story<BoardStoryArgs> = {
  name: "Pick a serif, reload, undo",
  play: pickSerifReloadAndUndo,
};

/**
 * A sticky's Aa switch gives its text the handwritten face and back.
 */
export const StickyAa: Story<BoardStoryArgs> = {
  name: "Sticky Aa switch",
  play: stickyAaSwitchesHandwritten,
};

/**
 * A sticky in every typeface of the list, each in Latin and in Cyrillic, with one in a face this
 * build does not list drawn in the default.
 */
export const EveryFace: Story<BoardStoryArgs> = {
  name: "A sticky in every face",
};

/**
 * A note in every typeface of the list: its paragraph, heading and checklist label are drawn in
 * the face its style names, and its Solve line keeps the mono face (#2885).
 */
export const NoteProseInEveryFace: Story<BoardStoryArgs> = {
  name: "A note's prose in every face",
  args: { fixture: "note-faces", count: 0, zoom: 0.6, contextUi: false },
  play: noteProseDrawsInItsFace,
};

/**
 * A note that names no face draws its prose as it always did.
 */
export const NoteWithoutAFace: Story<BoardStoryArgs> = {
  name: "A note with no face set",
  args: { fixture: "note-no-face", count: 0, zoom: 0.6, contextUi: false },
  play: noteWithoutAFaceIsAsBefore,
};
