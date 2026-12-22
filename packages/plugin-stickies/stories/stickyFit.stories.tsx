/**
 * @module
 * The sticky's fitted text stories (#106): equal stickies with 1, 10, 100 and 1,000 words, each
 * keeping its size and stepping its type down to fit, typing into one stepping its type down
 * while its height stays, short words in wide letters shown whole (#694), and short lines typed
 * into one showing no scroll bar (#1814), in both themes.
 */
import {
  moreWordsSmallerType,
  shortLinesShowNoScrollBar,
  shortWordsShowWhole,
  typingStepsTheTypeDown,
} from "../../../storybook/harness/stickyFitPlays.ts";
import {
  liftLandsUnderAStickyInThePicture,
  wideStickyRowExportsWithoutBlackBoxes,
} from "../../../storybook/harness/stickyExportPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The fitted text stories: four stickies at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Sticky/AutoText",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "fitted-text", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * 1, 10, 100 and 1,000 words on equal stickies: the more words, the smaller the type, and the
 * 1,000 clipped with a fade.
 */
export const Words: Story<BoardStoryArgs> = {
  name: "1, 10, 100 and 1,000 words",
  play: () => moreWordsSmallerType(),
};

/**
 * Typing into a sticky steps its type down; its height stays.
 */
export const Typing: Story<BoardStoryArgs> = {
  name: "Typing steps the type down",
  play: () => typingStepsTheTypeDown(),
};

/**
 * "Ship", "WWW" and "Mm" on 200 by 160 stickies: every letter shows, on one line (#694).
 */
export const ShortWords: Story<BoardStoryArgs> = {
  name: "Short words show whole",
  play: () => shortWordsShowWhole(),
};

/**
 * Four short lines typed into a sticky: no scroll bar shows inside it and the text keeps its
 * wrap (#1814).
 */
export const ShortLinesNoScrollBar: Story<BoardStoryArgs> = {
  name: "Short lines show no scroll bar",
  play: () => shortLinesShowNoScrollBar(),
};

/**
 * A row of stickies 36,000 units wide painted into a picture at about a quarter: nothing in it is
 * black, so a big board's export is whole.
 */
export const WideRowExport: Story<BoardStoryArgs> = {
  name: "A wide row exports without black boxes",
  play: () => wideStickyRowExportsWithoutBlackBoxes(),
};

/**
 * Two stickies painted at twice the scale: each one's lift lands under it in the picture.
 */
export const LiftInExport: Story<BoardStoryArgs> = {
  name: "An export paints the lift under a sticky",
  play: () => liftLandsUnderAStickyInThePicture(),
};
