/**
 * @module
 * Contrast (#130), run in both themes: every palette fill and three custom ones with their text
 * at Auto, read back from the kit's cards; a white note's light gray text warning in its Text
 * color popover; and 100 styled blocks whose text still reads after the theme switches under
 * them. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  everyFillReads,
  lowTextWarns,
  themeSwitchKeepsInkReadable,
} from "../../../storybook/harness/contrastPlays.ts";

/**
 * The contrast board at 70%, where the kit's cards draw, with the context toolbar.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Contrast",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "contrast", count: 0, zoom: 0.7, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every fill with its text at Auto.
 */
export const EveryFillAutoInk: Story<BoardStoryArgs> = {
  name: "Every fill, Auto ink",
  play: everyFillReads,
};

/**
 * Light gray text on a white note: the warning, both ratios.
 */
export const LowContrastWarning: Story<BoardStoryArgs> = {
  name: "Low contrast warning",
  args: { zoom: 1 },
  play: lowTextWarns,
};

/**
 * 100 styled blocks with the theme switched under them.
 */
export const ThemeSwitch: Story<BoardStoryArgs> = {
  name: "Theme switch, 100 styled blocks",
  args: { fixture: "generated", count: 100, styled: true, zoom: 0.36 },
  play: themeSwitchKeepsInkReadable,
};
