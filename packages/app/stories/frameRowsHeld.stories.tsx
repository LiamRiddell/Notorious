/**
 * @module
 * The frame rows the MVP holds back (ADR-0421), run in both themes: a selected frame's toolbar has
 * no Clip content, Fit to contents or Select contents. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { frameRowsHeld } from "../../../storybook/harness/clipFramePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { HeldFeatures } from "./heldFeatures.tsx";

/**
 * The frame contents board, drawn with every held feature held back.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Frame rows, held back",
  render: (args) => (
    <HeldFeatures publicBuild>
      <BoardStory {...args} />
    </HeldFeatures>
  ),
  args: { fixture: "frame-contents", count: 0, zoom: 0.6, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A frame's toolbar without Clip contents, Fit to contents and Select contents.
 */
export const RowsHeld: Story<BoardStoryArgs> = {
  name: "Clip, Fit and Select contents held back",
  play: frameRowsHeld,
};
