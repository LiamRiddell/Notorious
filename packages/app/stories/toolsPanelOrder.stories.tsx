/**
 * @module
 * Arranging the pinned tools inside the More tools panel (ADR-0465), run in both themes: the "On
 * the rail" list at rest, a tool moved with the keyboard (Space, arrows, Space), a move cancelled
 * with Escape, a tool dragged with the insertion line, and a move undone with Ctrl+Z. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  orderDragShowsLine,
  orderKeyboardCancel,
  orderKeyboardMove,
  orderListShows,
  orderUndoesAMove,
} from "../../../storybook/harness/railOrderPlays.ts";
import { RailStory, type RailStoryArgs } from "../../../storybook/harness/railStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The app's rail with its default layout and the panel open.
 */
const meta: StoryMeta<RailStoryArgs> = {
  title: "Board/Tools panel order",
  render: (args) => <RailStory {...args} />,
  args: { slots: "app", height: 0, undo: 0, redo: 0, tool: "select", flyout: "", layout: "" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The list at rest: the pinned tools in rail order, a grip on each.
 */
export const ListAtRest: Story<RailStoryArgs> = {
  name: "On the rail list at rest",
  play: orderListShows,
};

/**
 * Space, Down, Space moves the first tool one place; every step is said.
 */
export const KeyboardMove: Story<RailStoryArgs> = {
  name: "Move a tool with the keyboard",
  play: orderKeyboardMove,
};

/**
 * Escape puts a held tool back.
 */
export const KeyboardCancel: Story<RailStoryArgs> = {
  name: "Cancel a move with Escape",
  play: orderKeyboardCancel,
};

/**
 * Dragging shows the insertion line; dropping moves the tool.
 */
export const DragWithLine: Story<RailStoryArgs> = {
  name: "Drag with the insertion line",
  play: orderDragShowsLine,
};

/**
 * Ctrl+Z takes the last move back.
 */
export const UndoMove: Story<RailStoryArgs> = {
  name: "Undo a move",
  play: orderUndoesAMove,
};
