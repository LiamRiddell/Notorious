/**
 * @module
 * Copy as image with Ctrl+Shift+C (#197), in both themes, with the image kept by the harness in
 * place of the system clipboard: three stickies copied as a PNG of their bounds and 16 units round
 * them at twice the board's scale, and the hint with nothing selected. Story files import only
 * the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { copyAsImage } from "../../../storybook/harness/clipboardPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The copies board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/CopyAsImage",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "copies", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Three stickies copied as a PNG.
 */
export const CopyAsImage: Story<BoardStoryArgs> = {
  name: "Three stickies as a PNG",
  play: copyAsImage,
};
