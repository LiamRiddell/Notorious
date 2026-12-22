/**
 * @module
 * The rows every kind shares that the MVP holds back (ADR-0421), run in both themes: a shape's menu
 * has no Flip, Save style as preset or Apply preset, and Shift+H flips nothing. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { flipHeld } from "../../../storybook/harness/flipPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { HeldFeatures } from "./heldFeatures.tsx";

/**
 * The flip board at 100%, drawn with every held feature held back.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Every kind, held back",
  render: (args) => (
    <HeldFeatures publicBuild>
      <BoardStory {...args} />
    </HeldFeatures>
  ),
  args: { fixture: "flip", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A shape's menu left open without the held rows, a toolbar with no Layout, and Shift+H doing nothing.
 */
export const RowsHeld: Story<BoardStoryArgs> = {
  name: "Flip, Save style as preset and Layout held back",
  play: flipHeld,
};
