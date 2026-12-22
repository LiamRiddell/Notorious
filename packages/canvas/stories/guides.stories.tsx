/**
 * @module
 * Alignment guides and snapping as the reference whiteboard audit asks (#21,
 * docs/features/canvas-interactions.md, Snapping and alignment guides), on the real board in both
 * themes (#1377): guides while moving and resizing, Ctrl turning them off, only blocks on screen
 * lined up with, Snap to grid and "Align objects" off. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  alignObjectsOffDrawsNoGuide,
  ctrlStaysPreciseWhileAltCopies,
  ctrlTurnsSnappingOff,
  guidesWhileMoving,
  guidesWhileResizing,
  onlyBlocksOnScreenAreLinedUpWith,
  snapToGridPutsTheCornerOnIt,
} from "../../../storybook/harness/guidePlays.ts";
import { sameSizeHeld, sameSizeWhileResizing } from "../../../storybook/harness/sizeSnapPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * Two stickies in a row and one below them, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Guides",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "spacing", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The zoom of the three resize stories: the per-kind row is 1,160 units wide, and the frame's corner
 * handle is kept clear of the edge scroll's zone, which at 100% pans the board until the first card
 * is cut off by the left edge (#3403). At 80% the whole row and the handle fit as they are.
 */
const ROW_ZOOM = 0.8;

/**
 * A sticky dragged near the others' top line snaps onto it, with a guide.
 */
export const WhileMoving: Story<BoardStoryArgs> = {
  name: "Guides while moving",
  play: guidesWhileMoving,
};

/**
 * Ctrl held moves the sticky exactly, with no guide.
 */
export const CtrlTurnsOff: Story<BoardStoryArgs> = {
  name: "Ctrl turns snapping off",
  play: ctrlTurnsSnappingOff,
};

/**
 * A block off screen is no line to snap to.
 */
/**
 * Ctrl and Alt held together: Alt drops a copy and Ctrl keeps it precise, with no guide.
 */
export const CtrlWithAltCopy: Story<BoardStoryArgs> = {
  name: "Ctrl keeps an Alt copy precise",
  play: () => ctrlStaysPreciseWhileAltCopies(),
};

export const OnlyOnScreen: Story<BoardStoryArgs> = {
  name: "Only blocks on screen",
  play: onlyBlocksOnScreenAreLinedUpWith,
};

/**
 * Snap to grid puts the dragged corner on the grid.
 */
export const SnapToGrid: Story<BoardStoryArgs> = {
  name: "Snap to grid",
  play: snapToGridPutsTheCornerOnIt,
};

/**
 * "Align objects" off draws no guide.
 */
export const AlignObjectsOff: Story<BoardStoryArgs> = {
  name: "Align objects off",
  play: alignObjectsOffDrawsNoGuide,
};

/**
 * A frame's side resized near a note's line snaps onto it.
 */
export const WhileResizing: Story<BoardStoryArgs> = {
  name: "Guides while resizing",
  args: { fixture: "per-kind", zoom: ROW_ZOOM },
  play: guidesWhileResizing,
};

/**
 * A frame's side resized to within a few units of the note's width takes that width, and a size
 * guide measures it and the note (#1818).
 */
export const SameSizeWhileResizing: Story<BoardStoryArgs> = {
  name: "Same size while resizing",
  args: { fixture: "per-kind", zoom: ROW_ZOOM },
  play: sameSizeWhileResizing,
};

/**
 * The same drag held where it snaps, the guide whole: a line under the frame and under
 * each block that shares its width, in the guide color.
 */
export const SameSizeHeld: Story<BoardStoryArgs> = {
  name: "Same size guide held",
  args: { fixture: "per-kind", zoom: ROW_ZOOM },
  play: sameSizeHeld,
};
