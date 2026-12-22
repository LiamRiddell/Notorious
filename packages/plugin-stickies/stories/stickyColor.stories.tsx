/**
 * @module
 * A sticky's color from its context toolbar (#214), in both themes: the Color item in each of
 * the reference whiteboard's sixteen sticky colors and split for a mixed selection, and three
 * stickies turned pink in one change that survives the board loading again and one Ctrl Z takes
 * back, and the next sticky added taking the last color until Reset default style (#200), and each
 * sticky on its color's paper with its lift and no edge (ADR-0442). Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  colorItemInEveryColor,
  eachStickyOnItsPaper,
  threeStickiesTurnPinkAndBack,
} from "../../../storybook/harness/stickyColorPlays.ts";
import { nextStickyTakesTheLastColor } from "../../../storybook/harness/lastStylePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board at 50%, with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Sticky color",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The Color item in all sixteen colors, and Mixed.
 */
export const EveryColor: Story<BoardStoryArgs> = {
  name: "Every color, and Mixed",
  play: colorItemInEveryColor,
};

/**
 * Three stickies picked Pink, the board loaded again, then Ctrl Z.
 */
export const ThreeTurnPink: Story<BoardStoryArgs> = {
  name: "Three stickies turn pink, and back",
  play: threeStickiesTurnPinkAndBack,
};

/**
 * One sticky turned pink; the next sticky added is pink, and after Reset default style the one
 * after is light yellow again (#200).
 */
export const NextTakesTheLastColor: Story<BoardStoryArgs> = {
  name: "The next sticky takes the last color",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  play: nextStickyTakesTheLastColor,
};

/**
 * Each of the sixteen stickies on its color's paper, with its lift and wash and no edge, the plain
 * one on light yellow (ADR-0442).
 */
export const OnItsPaper: Story<BoardStoryArgs> = {
  name: "Each sticky on its color's paper",
  play: eachStickyOnItsPaper,
};
