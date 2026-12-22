/**
 * @module
 * The draw order as the reference whiteboard audit asks (#21, docs/features/canvas-interactions.md,
 * Z-order and layering), on the real board in both themes (#1377): frames under their cards, one
 * order for the scene and the kit's cards, and a dragged card over the rest. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  draggedCardDrawnOnTop,
  framesUnderAndOneOrder,
} from "../../../storybook/harness/drawOrderPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board, a frame holding its cards, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Draw order",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The frame under its cards, and one order everywhere.
 */
export const FramesUnder: Story<BoardStoryArgs> = {
  name: "Frames under cards, one order",
  play: framesUnderAndOneOrder,
};

/**
 * A dragged card over the rest until let go.
 */
export const DraggedOnTop: Story<BoardStoryArgs> = {
  name: "A dragged card on top",
  play: draggedCardDrawnOnTop,
};
