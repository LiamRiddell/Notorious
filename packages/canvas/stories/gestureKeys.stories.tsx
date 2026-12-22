/**
 * @module
 * Keys during and around a gesture as the reference whiteboard audit asks (#21,
 * docs/features/canvas-interactions.md, Keyboard), on the real board in both themes (#1377): the
 * arrow nudge, a held one as one change (#1398), Escape and a blur mid-nudge, Escape, Delete and
 * Ctrl+Z mid-drag, and Space with a button focused. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  arrowsNudgeTheSelection,
  blurLandsAHeldNudge,
  deleteWaitsForTheDrag,
  escapeCancelsADrag,
  escapeDropsAHeldNudge,
  spaceOnAButtonIsTheButtons,
  undoMidDragStopsTheDrag,
} from "../../../storybook/harness/gestureKeyPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Keys mid-gesture",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The arrows nudge the selection, a held arrow as one change.
 */
export const Nudge: Story<BoardStoryArgs> = {
  name: "Arrows nudge the selection",
  play: arrowsNudgeTheSelection,
};

/**
 * Escape with an arrow held drops the nudge, nothing sent.
 */
export const EscapeMidNudge: Story<BoardStoryArgs> = {
  name: "Escape mid-nudge",
  play: escapeDropsAHeldNudge,
};

/**
 * The window losing focus with an arrow held lands the nudge where it shows.
 */
export const BlurMidNudge: Story<BoardStoryArgs> = {
  name: "Focus lost mid-nudge",
  play: blurLandsAHeldNudge,
};

/**
 * Escape mid-drag puts the block back.
 */
export const EscapeMidDrag: Story<BoardStoryArgs> = {
  name: "Escape mid-drag",
  play: escapeCancelsADrag,
};

/**
 * Delete mid-drag waits for the drag.
 */
export const DeleteMidDrag: Story<BoardStoryArgs> = {
  name: "Delete mid-drag",
  play: deleteWaitsForTheDrag,
};

/**
 * Ctrl+Z mid-drag stops the drag and undoes nothing.
 */
export const UndoMidDrag: Story<BoardStoryArgs> = {
  name: "Ctrl+Z mid-drag",
  play: undoMidDragStopsTheDrag,
};

/**
 * Space with a rail button focused is the button's.
 */
export const SpaceOnAButton: Story<BoardStoryArgs> = {
  name: "Space on a focused button",
  args: { rail: true },
  play: spaceOnAButtonIsTheButtons,
};
