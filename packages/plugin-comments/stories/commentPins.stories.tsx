/**
 * @module
 * Comment pins on real blocks (#208, ADR-0192), in both themes: a thread on a sticky inside a
 * frame and one on another frame. Dragging the sticky carries its pin frame by frame and leaves
 * it on the sticky where it lands, the frame's pin staying; a pan carries both. Every story runs
 * in the light and the dark theme (storybook/scripts/interactionTests.ts). Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  PIN_FOLLOW_THREADS,
  pinFollowsADraggedSticky,
  pinsFollowAPan,
} from "../../../storybook/harness/pinFollowPlays.ts";
import { commentPinRowsMeasured } from "../../../storybook/harness/chromeRowPlays.ts";
import { crowdedBoardOfPins } from "../../../storybook/harness/largeKindPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two frames, the first holding three stickies, with a thread on a sticky and one on a frame.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Comments/On blocks",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", zoom: 0.8, comments: PIN_FOLLOW_THREADS },
};

export default meta;

/**
 * Dragging the commented sticky carries its pin.
 */
export const DragASticky: Story<BoardStoryArgs> = {
  name: "A dragged sticky carries its pin",
  play: pinFollowsADraggedSticky,
};

/**
 * A pan carries every pin.
 */
export const Pan: Story<BoardStoryArgs> = {
  name: "A pan carries the pins",
  play: pinsFollowAPan,
};

/**
 * A board of 600 comments fitted to the screen (#2926): more pins than can be told apart, so the
 * layer draws one for each cell of a grid, the open and unread ones first, each saying how many it
 * stands for, and a note at its foot (and a status line for a screen reader) says so and where every
 * comment is. Zooming in draws every pin and takes the note away. The accessibility check is on: 600
 * buttons, nearly all hidden, are quick to check.
 */
export const Crowded: Story<BoardStoryArgs> = {
  name: "A crowded board groups its pins and says so",
  args: { fixture: "generated", count: 600, largeOf: "comment", comments: undefined },
  play: () => crowdedBoardOfPins(600),
};

/**
 * The comment pin and the card beside it at 25%, 100% and 400% (V24 of the visual pass, #3453): the
 * pin is `comment-pin-size` square with a 1 px `border` and the `shadow-card` lift, its card opens
 * a pin and a `chrome-gap` to its right, and both hold their size on screen at every zoom.
 */
export const PinRows: Story<BoardStoryArgs> = {
  name: "Pin rows at 25%, 100% and 400%",
  play: commentPinRowsMeasured,
};
