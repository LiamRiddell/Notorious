/**
 * @module
 * The eyedropper (#220, ADR-0181), in both themes on the board of one block of each kind with its
 * sticky pink: the loupe over the sticky naming Pink, Tab writing it in RGB; a click setting the
 * note's fill pink in one change, undone with Ctrl+Z; and Escape stopping it, with I doing
 * nothing when nothing is selected. Story files import only the harness (ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  dropperFromPopover,
  escapeAndNothingSelected,
  loupeOverSticky,
  pickPinkFromSticky,
} from "../../../storybook/harness/eyedropperPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%, with the page's keys.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Eyedropper",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The loupe over the pink sticky, left picking for the picture.
 */
export const Loupe: Story<BoardStoryArgs> = {
  name: "Loupe",
  play: loupeOverSticky,
};

/**
 * A click on the pink sticky colors the note, then Ctrl+Z.
 */
export const PickPink: Story<BoardStoryArgs> = {
  name: "Pick pink from a sticky",
  play: pickPinkFromSticky,
};

/**
 * Escape stops it; with nothing selected, I starts nothing.
 */
export const EscapeAndNothingSelected: Story<BoardStoryArgs> = {
  name: "Escape, and nothing selected",
  play: escapeAndNothingSelected,
};

/**
 * The fill's picker's dropper starts the eyedropper on the note's fill.
 */
export const FromThePicker: Story<BoardStoryArgs> = {
  name: "From the picker's dropper",
  play: dropperFromPopover,
};
