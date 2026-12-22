/**
 * @module
 * The type size (#217), run in both themes on the sizes board: the size cell at Auto, at a
 * number and, for two sizes, Mixed (the sticky's size cell sits in More at its width cap); three
 * stickies of different lengths taking the largest size that fits all three, with "abc" refused;
 * and the size keys. Story files import only the
 * harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  autoSizeChosen,
  mixedSizeBox,
  sizeCellReads,
  sizeKeysStepTheSize,
  threeStickiesTakeTheLargestThatFits,
} from "../../../storybook/harness/sizePlays.ts";

/**
 * The sizes board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Font size",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "sizes", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky at Auto.
 */
export const Auto: Story<BoardStoryArgs> = {
  name: "Auto",
  play: autoSizeChosen,
};

/**
 * A note at its own 14.
 */
export const Numeric: Story<BoardStoryArgs> = {
  name: "A number",
  play: sizeCellReads(["size-note"], "style.size.fontSize.style", "14"),
};

/**
 * Two stickies of 18 and 36: Font size in More lists the sizes with none chosen.
 */
export const Mixed: Story<BoardStoryArgs> = {
  name: "Mixed",
  play: mixedSizeBox,
};

/**
 * Three stickies of different lengths: the sizes the longest would outgrow dimmed, the largest
 * left chosen, "abc" refused in a note's size box.
 */
export const LargestThatFits: Story<BoardStoryArgs> = {
  name: "Three stickies take the largest size that fits",
  play: threeStickiesTakeTheLargestThatFits,
};

/**
 * Ctrl+Shift+. and Ctrl+Shift+, step a note's size.
 */
export const SizeKeys: Story<BoardStoryArgs> = {
  name: "Size keys",
  play: sizeKeysStepTheSize,
};
