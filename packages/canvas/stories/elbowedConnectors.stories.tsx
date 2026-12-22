/**
 * @module
 * Elbowed connectors (#57) on the real board in both themes: every pair of sides joined at right
 * angles, and a line that keeps its right angles while one of its blocks is dragged round the
 * other. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { dragAroundHub, elbowedSheet } from "../../../storybook/harness/elbowedPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The elbowed sheet, fitted.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Elbowed connectors",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "elbowed", count: 0 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every side to every side, at right angles.
 */
export const EverySidePair: Story<BoardStoryArgs> = {
  name: "Every side pair",
  play: () => elbowedSheet(),
};

/**
 * Mover dragged round Hub, the line at right angles all the way.
 */
export const DragAround: Story<BoardStoryArgs> = {
  name: "Drag one block round the other",
  play: () => dragAroundHub(),
};
