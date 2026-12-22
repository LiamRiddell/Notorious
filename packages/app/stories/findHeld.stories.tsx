/**
 * @module
 * Find with Find and replace held back for the MVP (ADR-0421), run in both themes: the open bar has
 * the field, the count, the filter and its buttons, no chevron and no replace row, and Ctrl+H
 * opens nothing. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { findReplaceHeld } from "../../../storybook/harness/findPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { HeldFeatures } from "./heldFeatures.tsx";

/**
 * The small board, drawn with every held feature held back.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Find, held back",
  render: (args) => (
    <HeldFeatures>
      <BoardStory {...args} />
    </HeldFeatures>
  ),
  args: { fixture: "small", count: 0, zoom: 1, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The bar with a word typed: no chevron, no replace row, and Ctrl+H changes nothing.
 */
export const ReplaceHeld: Story<BoardStoryArgs> = {
  name: "Find and replace held back",
  play: findReplaceHeld,
};
