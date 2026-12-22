/**
 * @module
 * Dragging and selecting as the reference whiteboard audit asks (#21,
 * docs/features/canvas-interactions.md, Drag to move, Multi-select, Marquee selection and Frames),
 * on the real board in both themes (#1377). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  cardDraggedOutLeavesItsFrame,
  clickModifiersToggle,
  dragOneOfSelectionMovesAll,
  everyBlockDraggedAsOneChange,
  marqueeSelectionFollowsAndEscapeGivesBack,
  marqueeWithShiftAdds,
  remoteMoveLosesToTheDrag,
  sameBarEveryWayOfSelecting,
  shiftDragAddsAndMoves,
  tinyMarqueeIsAClick,
  zoomMidDragKeepsTheBlock,
} from "../../../storybook/harness/dragSelectPlays.ts";
import { MAX_GENERATED_BLOCKS } from "../../../storybook/harness/fixtures/baseBoards.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Drag and select",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A drag of one selected block moves the selection.
 */
export const DragOneOfMany: Story<BoardStoryArgs> = {
  name: "A drag of one selected block moves all",
  play: dragOneOfSelectionMovesAll,
};

/**
 * Shift and a drag on an unselected block add it, then move both.
 */
export const ShiftDrag: Story<BoardStoryArgs> = {
  name: "Shift and a drag add a block",
  play: shiftDragAddsAndMoves,
};

/**
 * Shift and Ctrl clicks toggle a block in and out.
 */
export const ClickModifiers: Story<BoardStoryArgs> = {
  name: "Shift and Ctrl clicks toggle",
  play: clickModifiersToggle,
};

/**
 * Someone else's move mid-drag loses to the drag.
 */
export const MovedMidDrag: Story<BoardStoryArgs> = {
  name: "Moved by someone else mid-drag",
  play: remoteMoveLosesToTheDrag,
};

/**
 * A zoom mid-drag keeps the block under the pointer.
 */
export const ZoomMidDrag: Story<BoardStoryArgs> = {
  name: "A zoom mid-drag",
  play: zoomMidDragKeepsTheBlock,
};

/**
 * Shift and a marquee add to the selection.
 */
export const MarqueeAdds: Story<BoardStoryArgs> = {
  name: "Shift and a marquee add",
  play: marqueeWithShiftAdds,
};

/**
 * The selection follows a growing marquee; Escape gives the old one back.
 */
export const MarqueeGrows: Story<BoardStoryArgs> = {
  name: "A growing marquee, then Escape",
  play: marqueeSelectionFollowsAndEscapeGivesBack,
};

/**
 * A marquee under the drag threshold is a click.
 */
export const TinyMarquee: Story<BoardStoryArgs> = {
  name: "A marquee too small is a click",
  play: tinyMarqueeIsAClick,
};

/**
 * A card dragged out of its frame leaves it.
 */
export const LeaveAFrame: Story<BoardStoryArgs> = {
  name: "A card dragged out leaves its frame",
  args: { fixture: "small", zoom: 0 },
  play: cardDraggedOutLeavesItsFrame,
};

/**
 * Every one of 10,000 blocks dragged as one change.
 */
export const EveryBlock: Story<BoardStoryArgs> = {
  name: "10,000 blocks dragged as one change",
  args: { fixture: "generated", count: MAX_GENERATED_BLOCKS, zoom: 0 },
  play: everyBlockDraggedAsOneChange,
};

/**
 * Shift and a click, Ctrl and a click and a marquee with Shift give two blocks the same outlines,
 * box and context toolbar (B18, #1737).
 */
export const SameBarEveryWay: Story<BoardStoryArgs> = {
  name: "The same bar every way of selecting",
  args: { contextUi: true },
  play: sameBarEveryWayOfSelecting,
};
