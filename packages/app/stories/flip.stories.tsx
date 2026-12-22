/**
 * @module
 * Flipping (#163, ADR-0218), in both themes: Shift+H on a block arrow and a triangle swaps them,
 * each drawn mirrored, the line between them keeping its sides of the picture, and one Ctrl+Z takes
 * it back; Shift+V mirrors them top to bottom. A lone shape's menu offers no Flip row, which is held
 * for the alpha (ADR-0421), a sticky's offers none either, and Shift+H on it types an H. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { flipFromTheMenu, flipPairByKey } from "../../../storybook/harness/flipPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The flip board at 100%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Flip",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "flip", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Shift+H on the arrow and the triangle, Ctrl+Z, then Shift+V.
 */
export const ByKey: Story<BoardStoryArgs> = {
  name: "Shift+H swaps two shapes, Shift+V flips them in place",
  play: flipPairByKey,
};

/**
 * No Flip row on a lone shape's menu or a sticky's, and Shift+H typing into the sticky.
 */
export const FromTheMenu: Story<BoardStoryArgs> = {
  name: "No Flip rows on a shape's menu or a sticky's",
  play: flipFromTheMenu,
};
