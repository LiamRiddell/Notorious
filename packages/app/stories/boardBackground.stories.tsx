/**
 * @module
 * The board's background (#222, ADR-0254), run in both themes: the board menu's Board, Background
 * color lists Default and the eleven backgrounds as swatches in the theme on screen; choosing Dark
 * gray draws the board, its grid dots and its text block's ink in it while a note keeps its own
 * card, a reload keeps it, and Ctrl+Z takes it back. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  darkGrayReloadsAndUndoes,
  swatchesShow,
} from "../../../storybook/harness/boardBackgroundPlays.ts";
import {
  type BoardBackgroundArgs,
  BoardBackgroundStory,
} from "../../../storybook/harness/boardBackgroundStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * A board on the theme's own ground, with the board menu's Background color submenu to open.
 */
const meta: StoryMeta<BoardBackgroundArgs> = {
  title: "Board/Background",
  render: (args) => <BoardBackgroundStory {...args} />,
  args: { background: null, menuPath: "board/background" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The submenu reached by keys: Default and the eleven swatches, Default checked, and Space on
 * Dark gray drawing the board in it.
 */
export const Swatches: Story<BoardBackgroundArgs> = {
  name: "Swatches, by keys",
  args: { menuPath: "" },
  play: swatchesShow,
};

/**
 * Dark gray chosen, the board reloaded, then undone.
 */
export const DarkGray: Story<BoardBackgroundArgs> = {
  name: "Dark gray, reload, undo",
  play: darkGrayReloadsAndUndoes,
};

/**
 * A board that already has the black background: the swatch for Black is checked.
 */
export const OnBlack: Story<BoardBackgroundArgs> = {
  name: "On black",
  args: { background: "black", menuPath: "" },
};
