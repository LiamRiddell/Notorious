/**
 * @module
 * Resizing as the reference whiteboard audit asks (#21, docs/features/canvas-interactions.md,
 * Resize), on the real board in both themes (#1377): Shift, Alt, several blocks at once, the
 * smallest size, a collapsed note and a note's height at both levels of detail. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  altResizesAboutTheMiddle,
  collapsedNoteResizesItsWidth,
  cornerScalesTheSelection,
  noteOutlineAgreesFarOut,
  resizeStopsAtTheSmallest,
  shiftResizeKeepsTheRatio,
} from "../../../storybook/harness/resizePlays.ts";
import { handleHoldsItsSize } from "../../../storybook/harness/overlayHeldPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Resize",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Shift keeps the frame's proportions from a corner.
 */
export const ShiftKeepsRatio: Story<BoardStoryArgs> = {
  name: "Shift keeps the proportions",
  play: shiftResizeKeepsTheRatio,
};

/**
 * Alt resizes the frame about its middle.
 */
export const AltFromTheMiddle: Story<BoardStoryArgs> = {
  name: "Alt resizes about the middle",
  play: altResizesAboutTheMiddle,
};

/**
 * A corner of the box around two blocks scales both.
 */
export const Several: Story<BoardStoryArgs> = {
  name: "Two blocks scaled together",
  play: cornerScalesTheSelection,
};

/**
 * A handle past the far side stops at the smallest size.
 */
export const Smallest: Story<BoardStoryArgs> = {
  name: "Past the far side, the smallest size",
  play: resizeStopsAtTheSmallest,
};

/**
 * A collapsed note resizes from its sides only.
 */
export const Collapsed: Story<BoardStoryArgs> = {
  name: "A collapsed note, its width only",
  args: { fixture: "two-notes" },
  play: collapsedNoteResizesItsWidth,
};

/**
 * A note's outline is the same close up and far out.
 */
export const NoteFarOut: Story<BoardStoryArgs> = {
  name: "A note's height at both levels",
  play: noteOutlineAgreesFarOut,
};

/**
 * The frame's bottom right handle is the same size on screen at 25, 34, 36, 100 and 400 percent,
 * read from the pixels the scene's overlay draws (#3615).
 */
export const HandleHoldsItsSize: Story<BoardStoryArgs> = {
  name: "The handle holds its size at five zooms",
  play: () => handleHoldsItsSize("kind-frame"),
};
