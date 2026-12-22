/**
 * @module
 * A sticky picked up and put down (#1820, sticky.md section 11), in both themes: drawn
 * `scale-pickup` larger while a drag holds it and back to its own size once it is let go, and the
 * same size throughout with less motion. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  reducedMotionKeepsItsSize,
  stickyRisesWhileHeld,
} from "../../../storybook/harness/pickUpPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The frames board at 100%, whose frame holds three stickies.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Pick up",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "frames", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky held by a drag is drawn larger by `scale-pickup`, and settles back once let go.
 */
export const RisesWhileHeld: Story<BoardStoryArgs> = {
  name: "A sticky rises while it is held",
  play: stickyRisesWhileHeld,
};

/**
 * With less motion the sticky keeps its size while it is held.
 */
export const ReducedMotion: Story<BoardStoryArgs> = {
  name: "Reduced motion keeps the size",
  play: reducedMotionKeepsItsSize,
};
