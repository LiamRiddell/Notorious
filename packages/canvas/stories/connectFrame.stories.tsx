/**
 * @module
 * Joining a line to a frame (#47) on the real board in both themes: a frame takes a connector end
 * within 12 pixels of its border or on its name band, never in its empty middle, and a selected
 * frame shows its four connection dots. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { connectAFrameByItsBorder } from "../../../storybook/harness/connectorPlays/connectorGhostPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky and the frame, fitted.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Connect a frame",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "connect-frame", count: 0, zoom: 0.5 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky's right dot dragged to the frame's border draws a line to the frame, and the selected
 * frame then shows its own four dots.
 */
export const ConnectAFrameByItsBorder: Story<BoardStoryArgs> = {
  name: "Drag from a sticky to a frame's border",
  play: connectAFrameByItsBorder,
};
