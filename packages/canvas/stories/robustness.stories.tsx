/**
 * @module
 * The paths real people take mid-gesture, as the reference whiteboard audit asks (#21,
 * docs/features/canvas-interactions.md, Robustness), on the real board in both themes (#1377): a
 * drag that leaves the window, a lost pointer, the window losing focus, a second pointer, a block
 * removed or held by someone else, and the board loaded again mid-drag. Story files import only
 * the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  blurStopsTheDragAndForgetsSpace,
  dragLeavesAndComesBack,
  heldBlockStaysPut,
  lostPointerStopsTheDrag,
  reloadMidDragDropsIt,
  removedMidDragIsLeftOut,
  secondPointerIsIgnored,
} from "../../../storybook/harness/robustnessPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Robustness",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A drag that leaves the window and comes back lands.
 */
export const LeaveTheWindow: Story<BoardStoryArgs> = {
  name: "A drag leaves the window and comes back",
  play: dragLeavesAndComesBack,
};

/**
 * A lost pointer stops the drag with nothing sent.
 */
export const LostPointer: Story<BoardStoryArgs> = {
  name: "A lost pointer mid-drag",
  play: lostPointerStopsTheDrag,
};

/**
 * The window losing focus stops the drag and forgets Space.
 */
export const WindowBlur: Story<BoardStoryArgs> = {
  name: "The window loses focus mid-drag",
  play: blurStopsTheDragAndForgetsSpace,
};

/**
 * A second pointer mid-drag is ignored.
 */
export const SecondPointer: Story<BoardStoryArgs> = {
  name: "A second pointer mid-drag",
  play: secondPointerIsIgnored,
};

/**
 * A block someone else removes mid-drag is left out.
 */
export const RemovedMidDrag: Story<BoardStoryArgs> = {
  name: "A block removed mid-drag",
  play: removedMidDragIsLeftOut,
};

/**
 * A block someone else holds stays put.
 */
export const HeldByOthers: Story<BoardStoryArgs> = {
  name: "A block someone else holds",
  play: heldBlockStaysPut,
};

/**
 * The board loaded again mid-drag drops the drag.
 */
export const ReloadMidDrag: Story<BoardStoryArgs> = {
  name: "The board loaded again mid-drag",
  play: reloadMidDragDropsIt,
};
