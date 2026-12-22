/**
 * @module
 * The board under fingers (#233, ADR-0108), in both themes, with synthetic touch pointers: two
 * fingers pinch to pan and zoom about their midpoint, a finger held still and lifted opens the
 * menu where it was, and a finger's drag pans the empty board and moves a card. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  fingerDragPansAndMoves,
  longPressOpensTheMenu,
  penEraserEndErases,
  pinchZoomsAboutTheFingers,
  trackpadPinchZoomsAboutThePointer,
} from "../../../storybook/harness/touchPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board, with the context toolbar and the menu, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Touch",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 0, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Two fingers spread to twice as far apart: twice the zoom, about the point between them.
 */
export const Pinch: Story<BoardStoryArgs> = {
  name: "Pinch",
  play: pinchZoomsAboutTheFingers,
};

/**
 * A macOS trackpad pinch (Safari's gesture events) zooms about the pointer.
 */
export const TrackpadPinch: Story<BoardStoryArgs> = {
  name: "Trackpad pinch",
  play: trackpadPinchZoomsAboutThePointer,
};

/**
 * A finger held still on a sticky and lifted opens its menu.
 */
export const LongPress: Story<BoardStoryArgs> = {
  name: "Long press",
  play: longPressOpensTheMenu,
};

/**
 * A finger's drag pans the empty board and moves a sticky.
 */
export const Drag: Story<BoardStoryArgs> = {
  name: "Drag",
  play: fingerDragPansAndMoves,
};

/**
 * A pen's eraser end erases two drawings with the Select tool picked, and the tip selects again.
 */
export const PenEraserEnd: Story<BoardStoryArgs> = {
  name: "Pen eraser end",
  args: { fixture: "drawings", zoom: 1 },
  play: penEraserEndErases,
};
