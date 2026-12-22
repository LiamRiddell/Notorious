/**
 * @module
 * The Present button in the people island (ADR-0462), run in both themes: on a board with frames
 * the button sits in the island at the board's top end, 40 px inside an island 48 tall, and runs
 * `app.view.present`; on a board with no frame there is no button and no island. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  presentButtonAbsentWithoutFrames,
  presentButtonRunsPresent,
} from "../../../storybook/harness/presentButtonPlays.ts";
import {
  PresentButtonStory,
  type PresentButtonStoryArgs,
} from "../../../storybook/harness/presentButtonStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<PresentButtonStoryArgs> = {
  title: "Board/Present button",
  render: (args) => <PresentButtonStory {...args} />,
  args: { slides: 3 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A board with three frames: the button is in the island and a press asks to present.
 */
export const WithFrames: Story<PresentButtonStoryArgs> = {
  name: "With frames",
  args: { slides: 3 },
  play: presentButtonRunsPresent,
};

/**
 * A board with no frame: no button, and no island around nothing.
 */
export const WithoutFrames: Story<PresentButtonStoryArgs> = {
  name: "Without frames",
  args: { slides: 0 },
  play: presentButtonAbsentWithoutFrames,
};
