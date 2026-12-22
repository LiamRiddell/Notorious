/**
 * @module
 * Following a link with a click, and Go back (#1253), in both themes: a click follows a linked
 * shape or text block on a board that is only viewed; while the board is edited a plain click and a
 * drag keep their meaning, Ctrl+click adds the block and never follows (ADR-0417 M3), Open link
 * follows, and Alt+Backspace goes back; and a click on a linked shape follows it while the frames are
 * presented. The title bar's Go back control is in
 * goBack.stories.tsx. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  clickFollowsWhilePresenting,
  clickFollowsWhileViewing,
  ctrlClickFollowsWhileEditing,
} from "../../../storybook/harness/followLinkPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The board of blocks that link somewhere, at 100% on its first slide, with the chrome drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Follow a link",
  render: (args) => <BoardStory {...args} />,
  args: {
    fixture: "linked",
    count: 0,
    zoom: 1,
    focus: "frame-start",
    contextUi: true,
    chrome: true,
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A board that is only viewed: one click on a linked shape asks about its site and opens it, one
 * click on a text block linking to a slide goes there, and Go back returns to the view.
 */
export const ClickWhileViewing: Story<BoardStoryArgs> = {
  name: "One click follows while viewing",
  args: { readOnly: "core_disconnected" },
  // Its last picture depends on how fast the machine draws (#1322, ADR-0020).
  tags: ["unsteady-picture"],
  play: clickFollowsWhileViewing,
};

/**
 * A board being edited: a plain click selects, a drag moves, Ctrl+click adds the block and follows
 * nothing, Open link follows, and Alt+Backspace goes back with the linked blocks selected.
 */
export const CtrlClickWhileEditing: Story<BoardStoryArgs> = {
  name: "Ctrl+click adds and Open link follows while editing",
  tags: ["unsteady-picture"],
  play: ctrlClickFollowsWhileEditing,
};

/**
 * Presenting the frames: a click on a linked shape follows its link, a link to a slide moves the
 * presentation there, and a click elsewhere steps on.
 */
export const ClickWhilePresenting: Story<BoardStoryArgs> = {
  name: "A click follows while presenting",
  tags: ["unsteady-picture"],
  play: clickFollowsWhilePresenting,
};
